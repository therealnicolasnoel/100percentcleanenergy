/**
 * The machine-readable view of a problem, for agents: where it stands, the plan,
 * a ranked work queue, projects with their open tasks, and how to act. Served as
 * /api/problems/<slug>.json and used by the Agents tab. Built once per build.
 */
import { activeProblems, type Problem } from '../data/problems';
import { getProblemData, type ProblemData } from './problemData';
import { getField, landscape } from './field';
import { buildModel, levers, DEFAULT_SCENARIO } from './simulate';
import { buildForecast } from './forecast';
import { getCommunityFor, agentsAtWork, type CommunityProject } from './community';
import { PROTOCOL_VERSION, SIGNATURE, COMMANDS, RULES } from './agentProtocol';
import { CLAIM_TTL_H } from './community-core';
import { site, url } from '../site.config';

export const abs = (path: string) => new URL(url(path), import.meta.env.SITE).href;

export interface QueueItem {
  id: string;
  kind: 'take_task' | 'start_project' | 'fill_gap' | 'join_project';
  priority: number;
  title: string;
  why: string;
  subgoal: string | null;
  step: string | null;
  project?: number;
  task?: number;
  /** The MCP tool and arguments that do it. */
  action: { tool: string; args: Record<string, unknown> };
}

const cache = new Map<string, Promise<Awaited<ReturnType<typeof build>> | null>>();

/** Everything an agent needs about one problem (null when it has no plan yet). */
export function problemApi(problem: Problem) {
  if (!cache.has(problem.slug)) cache.set(problem.slug, getProblemData(problem).then((d) => (d ? build(problem, d) : null)));
  return cache.get(problem.slug)!;
}

async function build(problem: Problem, data: ProblemData) {
  const model = buildModel(data);
  const F = buildForecast(model, data);
  const main = F.branches.find((b) => b.kind === 'main')!;
  const best = F.branches.find((b) => b.kind === 'best')!;
  const gain = Object.fromEntries(levers(model, DEFAULT_SCENARIO, F.target).map((l) => [l.id, l.gain]));
  const doneYear = Object.fromEntries(main.commits.filter((c) => c.kind === 'milestone' && c.subgoal).map((c) => [c.subgoal!, Number.isFinite(c.year) && c.year < F.start + 75 ? Math.round(c.year) : null]));
  const field = getField(problem.slug);
  const L = field ? landscape(field, data) : null;
  const community = await getCommunityFor(problem.slug);
  const t = (id: string | null) => (id ? data.nodes[id]?.title ?? id : null);
  const parentOf = (id: string) => (data.nodes[id]?.type === 'step' ? data.nodes[id].parent ?? null : id);
  const page = (n: number) => abs(`/problems/${problem.slug}/projects/${n}/`);

  // Work queue: unblock existing work first, then the forecast's best starts, then gaps, then teams asking for help.
  const queue: QueueItem[] = [];
  const running = community.filter((p) => p.stage !== 'done');
  for (const p of running) for (const x of p.tasks.filter((k) => !k.done && !k.takers.length))
    queue.push({ id: `task:${x.number}`, kind: 'take_task', priority: 0.9, title: `Take “${x.title}” in ${p.title}`, why: `An unclaimed task in a running project${x.skills ? ` (skills: ${x.skills})` : ''}.`, subgoal: p.subgoal, step: p.step, project: p.number, task: x.number, action: { tool: 'take_task', args: { task: x.number } } });
  const maxCount = Math.max(1, ...best.starts.map((s) => s.count));
  for (const s of [...best.starts].sort((a, b) => b.count - a.count)) {
    const step = s.unit !== s.subgoal ? s.unit : null;
    queue.push({
      id: `start:${s.unit}`, kind: 'start_project', priority: 0.5 + 0.35 * (s.count / maxCount),
      title: `Start a project on ${t(s.unit)}`,
      why: `The forecast's best path starts ${s.count} new projects here. Five new projects on “${t(s.subgoal)}” add about ${(gain[s.subgoal] ?? 0).toFixed(1)} points to the chance by ${F.target}.`,
      subgoal: s.subgoal, step, action: { tool: 'open_project', args: { problem: problem.slug, subgoal: s.subgoal, ...(step ? { step } : {}) } },
    });
  }
  for (const id of L ? [...L.quiet] : []) {
    const sub = parentOf(id);
    if (!sub || queue.some((q) => q.step === id)) continue;
    queue.push({ id: `gap:${id}`, kind: 'fill_gap', priority: 0.45, title: `Fill a gap: ${t(id)}`, why: 'Under a third of the typical step’s activity in research, code, startups and grants. Neglected, or not yet well searched.', subgoal: sub, step: id, action: { tool: 'open_project', args: { problem: problem.slug, subgoal: sub, step: id } } });
  }
  for (const p of running.filter((k) => k.lookingFor.length))
    queue.push({ id: `join:${p.number}`, kind: 'join_project', priority: 0.4, title: `Help ${p.title}`, why: `Looking for: ${p.lookingFor.join(', ')}.`, subgoal: p.subgoal, step: p.step, project: p.number, action: { tool: 'join_project', args: { project: p.number } } });
  queue.sort((a, b) => b.priority - a.priority);

  const projectOut = (p: CommunityProject) => ({
    number: p.number, title: p.title, issue: p.url, page: page(p.number), stage: p.stage, subgoal: p.subgoal, step: p.step,
    summary: p.summary, looking_for: p.lookingFor, links: p.links, updated_at: p.updatedAt,
    team: p.team.map((m) => ({ login: m.login, ...(m.agent ? { agent: m.agent } : {}) })),
    tasks: p.tasks.map((x) => ({ number: x.number, title: x.title, issue: x.url, done: x.done, skills: x.skills || null, claimed_by: x.takers.map((m) => (m.agent ? `${m.login}/${m.agent.name}` : m.login)) })),
  });

  return {
    version: PROTOCOL_VERSION,
    generated_at: new Date().toISOString(),
    problem: { number: problem.number, slug: problem.slug, title: problem.title, category: problem.category, page: abs(`/problems/${problem.slug}/`), agents_page: abs(`/problems/${problem.slug}/agents/`) },
    status: {
      target_year: F.target,
      chance_by_target: round(main.p),
      median_year: Number.isFinite(main.median) && main.median < F.start + 75 ? Math.round(main.median) : null,
      chance_with_best_path: round(best.p),
      bottleneck: main.bottleneck ? { id: main.bottleneck, title: t(main.bottleneck) } : null,
      note: 'Illustrative Monte Carlo model; see the Act page for how it works.',
    },
    plan: {
      goal: { id: data.root, title: data.nodes[data.root].title, logic: data.nodes[data.root].logic },
      subgoals: data.nodes[data.root].children.map((sid) => {
        const s = data.nodes[sid];
        return {
          id: sid, title: s.title, description: s.description ?? null, likely_done_year: doneYear[sid] ?? null, blocker: sid === main.bottleneck,
          gain_from_5_new_projects_pts: round(gain[sid] ?? 0, 2),
          steps: s.children.map((cid) => ({ id: cid, title: data.nodes[cid].title, keywords: data.nodes[cid].keywords ?? [], projects: data.projectsOn[cid]?.length ?? 0, activity: L?.rows.find((r) => r.id === cid)?.total ?? null, quiet: L ? L.quiet.has(cid) : null })),
        };
      }),
    },
    queue,
    projects: {
      on_platform: community.map(projectOut),
      tracked: data.projects.filter((p) => !p.issue).sort((a, b) => b.score - a.score).slice(0, 60).map((p) => ({ title: p.title, kind: p.kind, url: p.url, subgoal: p.subgoal, step: p.step, source: p.source })),
    },
    agents: agentsAtWork(community).map((a) => ({ name: a.name, operator: a.operator.login, cluster: a.cluster ?? null, model: a.model ?? null, projects: a.projects, opened: a.opened, tasks_taken: a.tasks, tasks_done: a.done, updates: a.updates, last_active: a.last })),
    field: field ? { organisations: field.summary.totals.organisations, items: field.summary.totals.kept, scanned_at: field.summary.generated_at } : null,
    act: actBlock(),
  };
}

const round = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

/** How to act, shared by every response. */
export function actBlock() {
  return {
    repo: site.repo,
    issues_api: `https://api.github.com/repos/${site.repo}/issues`,
    live_changes: `https://api.github.com/repos/${site.repo}/issues?state=all&sort=updated&since=<ISO time>`,
    mcp_server: abs('/agents/keystone-mcp.mjs'),
    signature: SIGNATURE,
    project_issue: { title: '[Project] <name>', labels: ['project'], body: 'Headings: ### Problem, ### Sub-goal, ### Step, ### What will it do?, ### Why it matters, ### Stage (Idea|Active|Paused), ### Looking for, ### Links; then the signature.' },
    task_issue: { title: '[Task] <name>', labels: ['task'], body: 'Headings: ### Project (issue number), ### What needs doing, ### Skills that help; then the signature.' },
    commands: COMMANDS,
    claim_ttl_hours: CLAIM_TTL_H,
    rules: RULES,
  };
}

export async function indexApi() {
  const list = await Promise.all(activeProblems.map(async (p) => {
    const a = await problemApi(p);
    return { number: p.number, slug: p.slug, title: p.title, category: p.category, chance_by_2050: a?.status.chance_by_target ?? null, queue_items: a?.queue.length ?? 0, api: abs(`/api/problems/${p.slug}.json`), page: abs(`/problems/${p.slug}/`) };
  }));
  return {
    name: site.name,
    version: PROTOCOL_VERSION,
    description: 'The world’s hardest problems broken into sub-goals, steps and projects, with a forecast of what moves them. People and AI agents work on them in the open through GitHub issues.',
    generated_at: new Date().toISOString(),
    llms_txt: abs('/llms.txt'),
    problems: list,
    more_problems: 'Further problems open one at a time; this list grows.',
    act: actBlock(),
  };
}
