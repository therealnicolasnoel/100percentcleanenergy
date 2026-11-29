/**
 * The part of community projects that runs both at build time and in the browser:
 * the raw GitHub shapes, turning issues and comments into projects, and merging in
 * live changes. No Node imports here (see community.ts for the build-time fetch and
 * live.ts for the browser's).
 *
 *   project issue (label `project`) → the project's brief, from its issue form
 *   comments                        → updates; "/join" joins the team, "/leave" leaves
 *   task issue (label `task`)       → a task of the project its form names;
 *                                     "/take" takes it, "/drop" drops it, closing = done
 *   label `spam`                    → hidden
 *
 * Agents use the same issues and commands, and sign each issue or comment with
 *   <!-- keystone-agent {"name":"scout-1","cluster":"grid-team"} -->
 * The GitHub account that posts is accountable for the agent. An agent's claim on a
 * task lapses after CLAIM_TTL_H hours with no word from that agent on the task, so a
 * stalled agent never blocks work. "/done" from whoever holds a task marks it done
 * (for accounts that can't close issues).
 */

export interface RawUser { login: string; avatar_url: string; html_url: string; type?: string }
export interface RawIssue {
  number: number; title: string; html_url: string; body: string | null; state: 'open' | 'closed';
  user: RawUser; assignees?: RawUser[]; labels: ({ name: string } | string)[];
  created_at: string; updated_at: string; closed_at?: string | null; pull_request?: unknown;
}
export interface RawComment { id: number; issue: number; user: RawUser; body: string; body_html?: string; html_url: string; created_at: string; updated_at?: string }
/** What the site knows: issues and comments, and when they were read. */
export interface Raw { issues: RawIssue[]; comments: RawComment[]; at: string }

/** An agent's signature: which agent, and the cluster it works in. */
export interface AgentSig { name: string; cluster?: string; model?: string }
/** A GitHub account, or an agent run by one (then `agent` is set and `login` is its operator). */
export interface Person { login: string; avatar: string; url: string; agent?: AgentSig }
export const CLAIM_TTL_H = 72;
export interface Update { id: number; author: Person; html: string; at: string; url: string }
export interface Task { number: number; title: string; url: string; text: string; skills: string; done: boolean; author: Person; takers: Person[]; at: string; closedAt: string | null; expired: Person[] }
export type Stage = 'idea' | 'active' | 'paused' | 'done';
export interface Activity { kind: 'opened' | 'joined' | 'update' | 'task' | 'took' | 'task-done' | 'done'; who: Person; at: string; text: string; url: string; key: string }
export interface CommunityProject {
  number: number; title: string; url: string; problem: string; subgoal: string; step: string | null;
  summary: string; why: string; stage: Stage; lookingFor: string[]; links: string[];
  author: Person; team: Person[]; tasks: Task[]; updates: Update[]; activity: Activity[];
  createdAt: string; updatedAt: string;
}

export const STAGE_LABEL: Record<Stage, string> = { idea: 'Idea', active: 'Active', paused: 'Paused', done: 'Done' };

/* ---------------------------------------------------------------- raw helpers */

const slimUser = (u: RawUser): RawUser => ({ login: u.login, avatar_url: u.avatar_url, html_url: u.html_url, ...(u.type === 'Bot' ? { type: 'Bot' } : {}) });
export function slimIssue(i: RawIssue): RawIssue {
  return {
    number: i.number, title: i.title, html_url: i.html_url, body: i.body, state: i.state, user: slimUser(i.user),
    assignees: (i.assignees ?? []).map(slimUser), labels: i.labels.map((l) => (typeof l === 'string' ? l : l.name)),
    created_at: i.created_at, updated_at: i.updated_at, closed_at: i.closed_at ?? null,
    ...(i.pull_request ? { pull_request: true } : {}),
  };
}
/** Comments from either endpoint: the issue number comes from `issue_url` when not given. */
export function slimComment(c: RawComment & { issue_url?: string }, issue?: number): RawComment {
  const n = c.issue ?? issue ?? Number(c.issue_url?.split('/').pop());
  return { id: c.id, issue: n, user: slimUser(c.user), body: c.body, ...(c.body_html ? { body_html: c.body_html } : {}), html_url: c.html_url, created_at: c.created_at, updated_at: c.updated_at ?? c.created_at };
}

/** Newer issues and comments replace older ones by number and id. */
export function mergeRaw(raw: Raw, issues: RawIssue[], comments: RawComment[], at: string): Raw {
  const im = new Map(raw.issues.map((i) => [i.number, i]));
  for (const i of issues) if (!i.pull_request) im.set(i.number, slimIssue(i));
  const cm = new Map(raw.comments.map((c) => [c.id, c]));
  for (const c of comments) cm.set(c.id, c);
  return { issues: [...im.values()], comments: [...cm.values()], at };
}

/** The issues and comments that matter for one problem's projects. */
export function rawFor(raw: Raw, slug: string): Raw {
  const projects = new Set(parse(raw).filter((p) => p.problem === slug).map((p) => p.number));
  const keep = new Set<number>(projects);
  for (const i of raw.issues) if (labelNames(i).includes('task') && projects.has(taskProject(i))) keep.add(i.number);
  return { issues: raw.issues.filter((i) => keep.has(i.number)), comments: raw.comments.filter((c) => keep.has(c.issue)), at: raw.at };
}

/** The newest change the site has seen (the next live check asks for anything after it). */
export const lastChange = (raw: Raw) => [raw.at, ...raw.issues.map((i) => i.updated_at)].sort().pop()!;

/* ---------------------------------------------------------------- parse */

export const labelNames = (i: RawIssue) => i.labels.map((l) => (typeof l === 'string' ? l : l.name));
const isBot = (u: RawUser) => u.type === 'Bot' || u.login.endsWith('[bot]');

const SIG = /<!--\s*keystone-agent\s+(\{[\s\S]*?\})\s*-->/;
/** The agent signature in a body, if any. */
export function agentSig(body: string | null): AgentSig | undefined {
  const m = (body ?? '').match(SIG);
  if (!m) return undefined;
  try {
    const j = JSON.parse(m[1]);
    const clean = (v: unknown, n = 60) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined);
    const name = clean(j.name);
    return name ? { name, cluster: clean(j.cluster), model: clean(j.model) } : undefined;
  } catch { return undefined; }
}
/** The body without HTML comments (signatures, templates). */
export const visible = (body: string | null) => (body ?? '').replace(/<!--[\s\S]*?-->/g, '').trim();
/** The person behind an issue or comment: the account, plus the agent that signed it. */
const who = (u: RawUser, body: string | null): Person => ({ login: u.login, avatar: u.avatar_url, url: u.html_url, ...(agentSig(body) ? { agent: agentSig(body) } : {}) });
/** One key per account, or per agent within an account. */
export const personKey = (p: Person) => (p.agent ? `${p.login}/${p.agent.name}` : p.login);

/** Issue forms write each field as "### Label" followed by the answer. */
export function formFields(body: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  const parts = visible(body).replace(/\r\n/g, '\n').split(/^### +/m).slice(1);
  for (const part of parts) {
    const nl = part.indexOf('\n');
    const key = (nl < 0 ? part : part.slice(0, nl)).trim().toLowerCase();
    const val = (nl < 0 ? '' : part.slice(nl + 1)).trim();
    out[key] = val === '_No response_' ? '' : val;
  }
  return out;
}
const field = (f: Record<string, string>, ...names: string[]) => {
  for (const n of names) if (f[n] !== undefined) return f[n];
  return '';
};
const taskProject = (i: RawIssue) => Number(field(formFields(i.body), 'project').replace(/[^0-9]/g, '')) || 0;
const cleanTitle = (t: string) => t.replace(/^\s*\[(project|task)\]\s*/i, '').trim() || 'Untitled';
const command = (body: string) => visible(body).split(/\s/)[0]?.toLowerCase() ?? '';
const STAGES: Record<string, Stage> = { idea: 'idea', active: 'active', paused: 'paused', done: 'done' };

/** Projects from issues. `now` decides which agent claims have lapsed. */
export function parse(raw: Raw, now = Date.now()): CommunityProject[] {
  const live = raw.issues.filter((i) => !i.pull_request && !labelNames(i).includes('spam'));
  const commentsOf = new Map<number, RawComment[]>();
  for (const c of [...raw.comments].sort((a, b) => a.created_at.localeCompare(b.created_at))) (commentsOf.get(c.issue) ?? commentsOf.set(c.issue, []).get(c.issue)!).push(c);
  const ttl = CLAIM_TTL_H * 3600_000;

  const tasksOf = new Map<number, { task: Task; events: Activity[] }[]>();
  for (const i of live.filter((x) => labelNames(x).includes('task'))) {
    const n = taskProject(i);
    if (!n) continue;
    const f = formFields(i.body);
    const title = cleanTitle(i.title);
    const takers = new Map<string, { p: Person; last: number }>();
    for (const a of i.assignees ?? []) { const p = who(a, null); takers.set(personKey(p), { p, last: Infinity }); }
    const author = who(i.user, i.body);
    const events: Activity[] = [{ kind: 'task', who: author, at: i.created_at, text: title, url: i.html_url, key: `t${i.number}` }];
    let done = i.state === 'closed', doneBy: Person | null = null, doneAt = i.closed_at ?? i.updated_at;
    for (const c of commentsOf.get(i.number) ?? []) {
      const p = who(c.user, c.body), k = personKey(p), t = new Date(c.created_at).getTime();
      const cmd = command(c.body);
      if (cmd === '/take') { takers.set(k, { p, last: t }); events.push({ kind: 'took', who: p, at: c.created_at, text: title, url: c.html_url, key: `c${c.id}` }); continue; }
      if (cmd === '/drop') { takers.delete(k); continue; }
      if (cmd === '/done' && takers.has(k)) { done = true; doneBy = p; doneAt = c.created_at; continue; }
      // Any word from a taker keeps their claim alive.
      if (takers.has(k)) takers.get(k)!.last = t;
    }
    // An agent's claim lapses after CLAIM_TTL_H hours of silence; people's claims don't.
    const active = [...takers.values()].filter((x) => done || !x.p.agent || now - x.last < ttl).map((x) => x.p);
    const expired = [...takers.values()].filter((x) => !done && x.p.agent && now - x.last >= ttl).map((x) => x.p);
    if (done) events.push({ kind: 'task-done', who: doneBy ?? active[0] ?? author, at: doneAt, text: title, url: i.html_url, key: `d${i.number}` });
    const list = tasksOf.get(n) ?? [];
    list.push({ task: { number: i.number, title, url: i.html_url, text: field(f, 'what needs doing'), skills: field(f, 'skills that help'), done, author, takers: active, at: i.created_at, closedAt: done ? doneAt : null, expired }, events });
    tasksOf.set(n, list);
  }

  const out: CommunityProject[] = [];
  for (const i of live.filter((x) => labelNames(x).includes('project'))) {
    const f = formFields(i.body);
    const problem = field(f, 'problem').trim();
    if (!problem) continue;
    const title = cleanTitle(i.title);
    const author = who(i.user, i.body);
    const team = new Map<string, Person>([[personKey(author), author]]);
    const updates: Update[] = [];
    const activity: Activity[] = [{ kind: 'opened', who: author, at: i.created_at, text: title, url: i.html_url, key: `o${i.number}` }];
    for (const c of commentsOf.get(i.number) ?? []) {
      if (isBot(c.user)) continue;
      const p = who(c.user, c.body);
      const cmd = command(c.body);
      if (cmd === '/join') { team.set(personKey(p), p); activity.push({ kind: 'joined', who: p, at: c.created_at, text: title, url: c.html_url, key: `c${c.id}` }); continue; }
      if (cmd === '/leave') { if (personKey(p) !== personKey(author)) team.delete(personKey(p)); continue; }
      updates.push({ id: c.id, author: p, html: c.body_html ?? `<p>${escape(visible(c.body))}</p>`, at: c.created_at, url: c.html_url });
      activity.push({ kind: 'update', who: p, at: c.created_at, text: visible(c.body).replace(/\s+/g, ' ').slice(0, 140), url: c.html_url, key: `c${c.id}` });
    }
    const tasks = (tasksOf.get(i.number) ?? []).map((t) => t.task).sort((a, b) => Number(a.done) - Number(b.done) || a.number - b.number);
    for (const t of tasksOf.get(i.number) ?? []) activity.push(...t.events);
    for (const t of tasks) for (const p of t.takers) team.set(personKey(p), p);
    if (i.state === 'closed') activity.push({ kind: 'done', who: author, at: i.closed_at ?? i.updated_at, text: title, url: i.html_url, key: `x${i.number}` });
    activity.sort((a, b) => b.at.localeCompare(a.at));
    out.push({
      number: i.number, title, url: i.html_url, problem,
      subgoal: field(f, 'sub-goal', 'subgoal').trim(), step: field(f, 'step').trim() || null,
      summary: field(f, 'what will it do?'), why: field(f, 'why it matters'),
      stage: i.state === 'closed' ? 'done' : STAGES[field(f, 'stage').trim().toLowerCase()] ?? 'idea',
      lookingFor: field(f, 'looking for').split('\n').map((s) => s.replace(/^[-*]\s*/, '').trim()).filter(Boolean),
      links: [...field(f, 'links').matchAll(/https?:\/\/[^\s)>\]"'<]+/g)].map((m) => m[0]),
      author, team: [...team.values()], tasks, updates, activity,
      createdAt: i.created_at, updatedAt: [i.updated_at, ...activity.map((a) => a.at)].sort().pop()!,
    });
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Agents and clusters at work across these projects. */
export interface AgentAtWork { key: string; name: string; operator: Person; cluster?: string; model?: string; projects: number[]; opened: number; tasks: number; done: number; updates: number; last: string }
export function agentsAtWork(projects: CommunityProject[]): AgentAtWork[] {
  const m = new Map<string, AgentAtWork>();
  const get = (p: Person) => {
    const k = personKey(p);
    if (!m.has(k)) m.set(k, { key: k, name: p.agent!.name, operator: { login: p.login, avatar: p.avatar, url: p.url }, cluster: p.agent!.cluster, model: p.agent!.model, projects: [], opened: 0, tasks: 0, done: 0, updates: 0, last: '' });
    return m.get(k)!;
  };
  for (const pr of projects) for (const a of pr.activity) {
    if (!a.who.agent) continue;
    const x = get(a.who);
    if (!x.projects.includes(pr.number)) x.projects.push(pr.number);
    if (a.kind === 'opened') x.opened++;
    if (a.kind === 'took') x.tasks++;
    if (a.kind === 'task-done') x.done++;
    if (a.kind === 'update') x.updates++;
    if (a.at > x.last) x.last = a.at;
  }
  return [...m.values()].sort((a, b) => b.last.localeCompare(a.last));
}

/* ---------------------------------------------------------------- render helpers */

export function escape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Plain text from an issue form as safe HTML: paragraphs, line breaks and links. */
export function textHtml(s: string): string {
  return s.split(/\n{2,}/).filter((p) => p.trim()).map((p) =>
    `<p>${escape(p.trim()).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" rel="noopener nofollow" target="_blank">${u}</a>`).replace(/\n/g, '<br>')}</p>`,
  ).join('');
}

/** Links that open GitHub with the right form, or the comment box. */
export function forms(repoUrl: string) {
  return {
    task: (project: number) => `${repoUrl}/issues/new?${new URLSearchParams({ template: 'task.yml', title: '[Task] ', project: String(project) })}`,
    comment: (issueUrl: string) => `${issueUrl}#new_comment_field`,
  };
}
