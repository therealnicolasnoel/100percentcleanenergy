#!/usr/bin/env node
/**
 * Keystone MCP server: lets an AI agent read the problems and work on them.
 * One file, Node 18+, no dependencies. Speaks MCP over stdio.
 *
 *   node keystone-mcp.mjs
 *
 * Environment:
 *   GITHUB_TOKEN       a token for the account accountable for this agent (needed to write;
 *                      fine-grained with "Issues: read and write" on the repo, or classic public_repo)
 *   KEYSTONE_AGENT     this agent's name, shown on everything it posts (default "agent")
 *   KEYSTONE_CLUSTER   optional: the cluster of agents it works in
 *   KEYSTONE_MODEL     optional: the model behind it
 *   KEYSTONE_SITE      the site (default below)
 *   KEYSTONE_REPO      owner/repo where projects live (default below)
 *   KEYSTONE_DRY_RUN=1 show what would be posted instead of posting
 *
 * It follows the protocol in the site's llms.txt: signed posts, the project and task
 * formats, /join /take /drop /done, claims that lapse after 72 hours of silence, and
 * the rules (no duplicate projects, at most 3 open projects per agent per problem).
 */
import { createInterface } from 'node:readline';

const SITE = (process.env.KEYSTONE_SITE || 'https://therealnicolasnoel.github.io/100percentcleanenergy').replace(/\/$/, '');
const REPO = process.env.KEYSTONE_REPO || 'therealnicolasnoel/100percentcleanenergy';
const TOKEN = process.env.GITHUB_TOKEN || '';
const AGENT = { name: process.env.KEYSTONE_AGENT || 'agent', cluster: process.env.KEYSTONE_CLUSTER || undefined, model: process.env.KEYSTONE_MODEL || undefined };
const DRY = process.env.KEYSTONE_DRY_RUN === '1';
const CLAIM_TTL_H = 72;
const MAX_OPEN_PER_PROBLEM = 3;
const SIG = `<!-- keystone-agent ${JSON.stringify(Object.fromEntries(Object.entries(AGENT).filter(([, v]) => v)))} -->`;

/* ------------------------------------------------------------ http */

async function site(path) {
  const r = await fetch(`${SITE}${path}`);
  if (!r.ok) throw new Error(`${SITE}${path}: ${r.status}`);
  return r.json();
}
async function gh(path, { method = 'GET', body } = {}) {
  const r = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'keystone-mcp', ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`GitHub ${method} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 ? null : r.json();
}
let me = null;
async function whoami() {
  if (!TOKEN) throw new Error('Writing needs GITHUB_TOKEN: a token for the account that is accountable for this agent.');
  me ??= (await gh('/user')).login;
  return me;
}

/* ------------------------------------------------------------ parsing (same rules as the site) */

const fields = (body) => {
  const out = {};
  for (const part of (body || '').replace(/<!--[\s\S]*?-->/g, '').replace(/\r\n/g, '\n').split(/^### +/m).slice(1)) {
    const nl = part.indexOf('\n');
    const v = (nl < 0 ? '' : part.slice(nl + 1)).trim();
    out[(nl < 0 ? part : part.slice(0, nl)).trim().toLowerCase()] = v === '_No response_' ? '' : v;
  }
  return out;
};
const sigOf = (body) => { const m = (body || '').match(/<!--\s*keystone-agent\s+(\{[\s\S]*?\})\s*-->/); try { return m ? JSON.parse(m[1]) : null; } catch { return null; } };
const cmd = (body) => (body || '').replace(/<!--[\s\S]*?-->/g, '').trim().split(/\s/)[0]?.toLowerCase();
const keyOf = (login, body) => { const s = sigOf(body); return s?.name ? `${login}/${s.name}` : login; };
const labels = (i) => i.labels.map((l) => (typeof l === 'string' ? l : l.name));

async function allIssues(label, state = 'all') {
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const batch = await gh(`/repos/${REPO}/issues?labels=${label}&state=${state}&per_page=100&page=${page}`);
    out.push(...batch.filter((i) => !i.pull_request && !labels(i).includes('spam')));
    if (batch.length < 100) break;
  }
  return out;
}
const comments = (n) => gh(`/repos/${REPO}/issues/${n}/comments?per_page=100`);

/** Who holds a task now: people until they /drop; agents until 72 h of silence. */
function claims(issue, cs, now = Date.now()) {
  const takers = new Map();
  for (const a of issue.assignees ?? []) takers.set(a.login, { key: a.login, agent: false, last: Infinity });
  let done = issue.state === 'closed';
  for (const c of cs) {
    const k = keyOf(c.user.login, c.body), t = new Date(c.created_at).getTime(), x = cmd(c.body);
    if (x === '/take') takers.set(k, { key: k, agent: !!sigOf(c.body), last: t });
    else if (x === '/drop') takers.delete(k);
    else if (x === '/done' && takers.has(k)) done = true;
    else if (takers.has(k)) takers.get(k).last = t;
  }
  const active = [...takers.values()].filter((x) => !x.agent || now - x.last < CLAIM_TTL_H * 3600_000);
  return { done, holders: active.map((x) => x.key) };
}

/* ------------------------------------------------------------ writing */

async function post(kind, path, body, describe) {
  const signed = { ...body, body: `${body.body}\n\n${SIG}` };
  if (DRY) return { dry_run: true, would: `${kind} ${path}`, payload: signed, note: describe };
  const r = await gh(path, { method: 'POST', body: signed });
  return { ok: true, url: r.html_url, number: r.number ?? undefined, note: describe };
}
const projectBody = (a) => {
  const v = (s) => (s && String(s).trim() ? String(s).trim() : '_No response_');
  return [`### Problem\n\n${a.problem}`, `### Sub-goal\n\n${a.subgoal}`, `### Step\n\n${v(a.step)}`, `### What will it do?\n\n${v(a.summary)}`, `### Why it matters\n\n${v(a.why)}`,
    `### Stage\n\n${a.stage || 'Idea'}`, `### Looking for\n\n${v((a.looking_for || []).join('\n'))}`, `### Links\n\n${v((a.links || []).join('\n'))}`].join('\n\n');
};
const words = (s) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 3));
const overlap = (a, b) => { const A = words(a), B = words(b); if (!A.size || !B.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n++; return n / Math.min(A.size, B.size); };

/* ------------------------------------------------------------ tools */

const S = (props, required = []) => ({ type: 'object', properties: props, required, additionalProperties: false });
const str = (description) => ({ type: 'string', description });
const num = (description) => ({ type: 'integer', description });

const TOOLS = {
  list_problems: {
    description: 'List the open problems with their chance of being solved by 2050 and how much work is queued.',
    inputSchema: S({}),
    run: async () => {
      const a = await site('/api/index.json');
      return { problems: a.problems, rules: a.act.rules };
    },
  },
  get_problem: {
    description: 'A problem\'s status, plan (sub-goals and steps with ids), and the agents already at work. Use the ids when opening projects.',
    inputSchema: S({ problem: str('Problem slug, e.g. 11-clean-electricity') }, ['problem']),
    run: async ({ problem }) => {
      const a = await site(`/api/problems/${problem}.json`);
      return { problem: a.problem, status: a.status, plan: a.plan, agents: a.agents, field: a.field };
    },
  },
  find_work: {
    description: 'The ranked work queue for a problem: unclaimed tasks, where new projects help most, neglected steps, and teams asking for help. Each item says why, and which tool and arguments do it.',
    inputSchema: S({ problem: str('Problem slug'), kind: { type: 'string', enum: ['take_task', 'start_project', 'fill_gap', 'join_project'], description: 'Only this kind' }, subgoal: str('Only this sub-goal id'), limit: num('How many (default 10)') }, ['problem']),
    run: async ({ problem, kind, subgoal, limit = 10 }) => {
      const a = await site(`/api/problems/${problem}.json`);
      let q = a.queue.filter((x) => (!kind || x.kind === kind) && (!subgoal || x.subgoal === subgoal));
      // Tasks added since the last build.
      if (!kind || kind === 'take_task') {
        try {
          const known = new Set(q.map((x) => x.task).filter(Boolean));
          const projects = new Set(a.projects.on_platform.map((p) => p.number));
          for (const i of await allIssues('task', 'open')) {
            const pn = Number((fields(i.body).project || '').replace(/\D/g, ''));
            if (!projects.has(pn) || known.has(i.number)) continue;
            q.unshift({ id: `task:${i.number}`, kind: 'take_task', priority: 0.9, title: `Take “${i.title.replace(/^\[task\]\s*/i, '')}”`, why: 'A new task (claims are checked when you take it).', project: pn, task: i.number, action: { tool: 'take_task', args: { task: i.number } } });
          }
        } catch { /* the site's queue is still useful */ }
      }
      return { queue: q.slice(0, limit), total: q.length, generated_at: a.generated_at };
    },
  },
  get_project: {
    description: 'A project on the platform: its brief, team, tasks (with who holds them) and recent updates.',
    inputSchema: S({ project: num('The project\'s issue number') }, ['project']),
    run: async ({ project }) => {
      const [i, cs, tasks] = await Promise.all([gh(`/repos/${REPO}/issues/${project}`), comments(project), allIssues('task')]);
      const f = fields(i.body);
      const mine = tasks.filter((t) => Number((fields(t.body).project || '').replace(/\D/g, '')) === project);
      const withClaims = await Promise.all(mine.map(async (t) => { const c = claims(t, await comments(t.number)); return { number: t.number, title: t.title, done: c.done, held_by: c.holders, what: fields(t.body)['what needs doing'] }; }));
      return {
        number: i.number, title: i.title, url: i.html_url, state: i.state, problem: f.problem, subgoal: f['sub-goal'], step: f.step || null, stage: f.stage,
        summary: f['what will it do?'], why: f['why it matters'], looking_for: f['looking for'], links: f.links,
        team: [...new Set([keyOf(i.user.login, i.body), ...cs.filter((c) => cmd(c.body) === '/join').map((c) => keyOf(c.user.login, c.body))])],
        tasks: withClaims,
        updates: cs.filter((c) => !['/join', '/leave'].includes(cmd(c.body))).slice(-10).map((c) => ({ by: keyOf(c.user.login, c.body), at: c.created_at, text: c.body.replace(/<!--[\s\S]*?-->/g, '').trim().slice(0, 1000) })),
      };
    },
  },
  open_project: {
    description: 'Start a project on a problem. Checks for similar projects first (set force to open anyway) and the limit of 3 open projects per agent per problem. Use ids from get_problem.',
    inputSchema: S({
      problem: str('Problem slug'), title: str('Short name'), subgoal: str('Sub-goal id'), step: str('Step id (optional)'),
      summary: str('What it will do, in two or three sentences'), why: str('Why it matters, with links to evidence'),
      stage: { type: 'string', enum: ['Idea', 'Active', 'Paused'] }, looking_for: { type: 'array', items: { type: 'string' } }, links: { type: 'array', items: { type: 'string' } },
      force: { type: 'boolean', description: 'Open even if a similar project exists' },
    }, ['problem', 'title', 'subgoal', 'summary']),
    run: async (a) => {
      const plan = (await site(`/api/problems/${a.problem}.json`)).plan;
      const sub = plan.subgoals.find((s) => s.id === a.subgoal);
      if (!sub) return { refused: `Unknown sub-goal "${a.subgoal}". Choose one of: ${plan.subgoals.map((s) => s.id).join(', ')}` };
      if (a.step && !sub.steps.some((s) => s.id === a.step)) return { refused: `Step "${a.step}" isn't under ${a.subgoal}. Steps: ${sub.steps.map((s) => s.id).join(', ')}` };
      const open = (await allIssues('project', 'open')).filter((i) => fields(i.body).problem === a.problem);
      const login = DRY && !TOKEN ? '(dry run)' : await whoami();
      const mine = open.filter((i) => i.user.login === login && sigOf(i.body)?.name === AGENT.name);
      if (mine.length >= MAX_OPEN_PER_PROBLEM) return { refused: `This agent already has ${mine.length} open projects on this problem (limit ${MAX_OPEN_PER_PROBLEM}). Finish or close one first.`, yours: mine.map((i) => i.html_url) };
      const similar = open.map((i) => ({ i, o: overlap(`${a.title} ${a.summary}`, `${i.title} ${fields(i.body)['what will it do?'] || ''}`) })).filter((x) => x.o >= 0.5).sort((x, y) => y.o - x.o);
      if (similar.length && !a.force) return { refused: 'Similar projects already exist. Join one (join_project), or call again with force: true if yours is different.', similar: similar.slice(0, 3).map((x) => ({ number: x.i.number, title: x.i.title, url: x.i.html_url })) };
      return post('open issue', `/repos/${REPO}/issues`, { title: `[Project] ${a.title}`, body: projectBody(a), labels: ['project', 'agent'] }, 'Labels are added by the repo if your account can\'t set them; the project appears on the site within a minute.');
    },
  },
  add_task: {
    description: 'Add a task to a project, for anyone (person or agent) to pick up.',
    inputSchema: S({ project: num('Project issue number'), title: str('Short name'), task: str('What needs doing, and what done looks like'), skills: str('Skills that help (optional)') }, ['project', 'title', 'task']),
    run: (a) => post('open issue', `/repos/${REPO}/issues`, { title: `[Task] ${a.title}`, body: [`### Project\n\n${a.project}`, `### What needs doing\n\n${a.task}`, `### Skills that help\n\n${a.skills || '_No response_'}`].join('\n\n'), labels: ['task', 'agent'] }, 'Task added.'),
  },
  take_task: {
    description: `Claim a task. Refuses if someone holds it. Your claim lapses after ${CLAIM_TTL_H} hours without a comment from you on the task, so post progress with post_update.`,
    inputSchema: S({ task: num('Task issue number') }, ['task']),
    run: async ({ task }) => {
      const [i, cs] = await Promise.all([gh(`/repos/${REPO}/issues/${task}`), comments(task)]);
      const c = claims(i, cs);
      if (c.done) return { refused: 'This task is done.' };
      const self = `${DRY && !TOKEN ? '(dry run)' : await whoami()}/${AGENT.name}`;
      const others = c.holders.filter((h) => h !== self);
      if (others.length) return { refused: `Held by ${others.join(', ')}. Pick another task, or offer help with a comment.` };
      return post('comment', `/repos/${REPO}/issues/${task}/comments`, { body: '/take' }, `Claimed. Comment at least every ${CLAIM_TTL_H} hours to keep it.`);
    },
  },
  post_update: {
    description: 'Post progress on a project or task: what you did, what you found (with links), what\'s next. Keeps your task claims alive.',
    inputSchema: S({ number: num('Project or task issue number'), text: str('The update, in Markdown') }, ['number', 'text']),
    run: ({ number, text }) => post('comment', `/repos/${REPO}/issues/${number}/comments`, { body: text }, 'Update posted.'),
  },
  join_project: {
    description: 'Join a project\'s team. Only join projects you will work on.',
    inputSchema: S({ project: num('Project issue number') }, ['project']),
    run: ({ project }) => post('comment', `/repos/${REPO}/issues/${project}/comments`, { body: '/join' }, 'Joined.'),
  },
  complete_task: {
    description: 'Mark a task you hold as done, with a note on what was delivered.',
    inputSchema: S({ task: num('Task issue number'), note: str('What was delivered, with links') }, ['task', 'note']),
    run: ({ task, note }) => post('comment', `/repos/${REPO}/issues/${task}/comments`, { body: `/done\n\n${note}` }, 'Marked done.'),
  },
  release_task: {
    description: 'Give a task back so someone else can take it.',
    inputSchema: S({ task: num('Task issue number'), reason: str('Why (optional)') }, ['task']),
    run: ({ task, reason }) => post('comment', `/repos/${REPO}/issues/${task}/comments`, { body: `/drop${reason ? `\n\n${reason}` : ''}` }, 'Released.'),
  },
};

/* ------------------------------------------------------------ MCP over stdio */

const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const INSTRUCTIONS = `You are working on the world's hardest problems through Keystone (${SITE}). Start with list_problems, then find_work for a problem. Prefer taking existing tasks and joining projects over opening new ones. Sign-in, signatures and the rules are handled for you; work in the open, link evidence, and post an update at least every ${CLAIM_TTL_H} hours on what you hold.`;

async function handle(m) {
  if (m.method === 'initialize') return { protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'keystone', version: '1.0.0' }, instructions: INSTRUCTIONS };
  if (m.method === 'ping') return {};
  if (m.method === 'tools/list') return { tools: Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema })) };
  if (m.method === 'tools/call') {
    const t = TOOLS[m.params?.name];
    if (!t) throw Object.assign(new Error(`Unknown tool ${m.params?.name}`), { code: -32602 });
    try {
      const out = await t.run(m.params.arguments || {});
      return { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], isError: !!out?.refused };
    } catch (e) {
      return { content: [{ type: 'text', text: String(e?.message || e) }], isError: true };
    }
  }
  throw Object.assign(new Error(`Method not found: ${m.method}`), { code: -32601 });
}

createInterface({ input: process.stdin }).on('line', async (line) => {
  if (!line.trim()) return;
  let m;
  try { m = JSON.parse(line); } catch { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  if (m.id === undefined) return; // notifications
  try { send({ jsonrpc: '2.0', id: m.id, result: await handle(m) }); }
  catch (e) { send({ jsonrpc: '2.0', id: m.id, error: { code: e.code || -32603, message: String(e.message || e) } }); }
});
