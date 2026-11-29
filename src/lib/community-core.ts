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

export interface Person { login: string; avatar: string; url: string }
export interface Update { id: number; author: Person; html: string; at: string; url: string }
export interface Task { number: number; title: string; url: string; text: string; skills: string; done: boolean; author: Person; takers: Person[]; at: string; closedAt: string | null }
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
const person = (u: RawUser): Person => ({ login: u.login, avatar: u.avatar_url, url: u.html_url });
const isBot = (u: RawUser) => u.type === 'Bot' || u.login.endsWith('[bot]');

/** Issue forms write each field as "### Label" followed by the answer. */
export function formFields(body: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  const parts = (body ?? '').replace(/\r\n/g, '\n').split(/^### +/m).slice(1);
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
const command = (body: string) => body.trim().split(/\s/)[0]?.toLowerCase() ?? '';
const STAGES: Record<string, Stage> = { idea: 'idea', active: 'active', paused: 'paused', done: 'done' };

export function parse(raw: Raw): CommunityProject[] {
  const live = raw.issues.filter((i) => !i.pull_request && !labelNames(i).includes('spam'));
  const commentsOf = new Map<number, RawComment[]>();
  for (const c of [...raw.comments].sort((a, b) => a.created_at.localeCompare(b.created_at))) (commentsOf.get(c.issue) ?? commentsOf.set(c.issue, []).get(c.issue)!).push(c);

  const tasksOf = new Map<number, { task: Task; events: Activity[] }[]>();
  for (const i of live.filter((x) => labelNames(x).includes('task'))) {
    const n = taskProject(i);
    if (!n) continue;
    const f = formFields(i.body);
    const title = cleanTitle(i.title);
    const takers = new Map<string, Person>();
    for (const a of i.assignees ?? []) takers.set(a.login, person(a));
    const events: Activity[] = [{ kind: 'task', who: person(i.user), at: i.created_at, text: title, url: i.html_url, key: `t${i.number}` }];
    for (const c of commentsOf.get(i.number) ?? []) {
      const cmd = command(c.body);
      if (cmd === '/take') { takers.set(c.user.login, person(c.user)); events.push({ kind: 'took', who: person(c.user), at: c.created_at, text: title, url: c.html_url, key: `c${c.id}` }); }
      if (cmd === '/drop') takers.delete(c.user.login);
    }
    const done = i.state === 'closed';
    if (done) events.push({ kind: 'task-done', who: [...takers.values()][0] ?? person(i.user), at: i.closed_at ?? i.updated_at, text: title, url: i.html_url, key: `d${i.number}` });
    const list = tasksOf.get(n) ?? [];
    list.push({ task: { number: i.number, title, url: i.html_url, text: field(f, 'what needs doing'), skills: field(f, 'skills that help'), done, author: person(i.user), takers: [...takers.values()], at: i.created_at, closedAt: i.closed_at ?? null }, events });
    tasksOf.set(n, list);
  }

  const out: CommunityProject[] = [];
  for (const i of live.filter((x) => labelNames(x).includes('project'))) {
    const f = formFields(i.body);
    const problem = field(f, 'problem').trim();
    if (!problem) continue;
    const title = cleanTitle(i.title);
    const team = new Map<string, Person>([[i.user.login, person(i.user)]]);
    const updates: Update[] = [];
    const activity: Activity[] = [{ kind: 'opened', who: person(i.user), at: i.created_at, text: title, url: i.html_url, key: `o${i.number}` }];
    for (const c of commentsOf.get(i.number) ?? []) {
      if (isBot(c.user)) continue;
      const cmd = command(c.body);
      if (cmd === '/join') { team.set(c.user.login, person(c.user)); activity.push({ kind: 'joined', who: person(c.user), at: c.created_at, text: title, url: c.html_url, key: `c${c.id}` }); continue; }
      if (cmd === '/leave') { if (c.user.login !== i.user.login) team.delete(c.user.login); continue; }
      updates.push({ id: c.id, author: person(c.user), html: c.body_html ?? `<p>${escape(c.body)}</p>`, at: c.created_at, url: c.html_url });
      activity.push({ kind: 'update', who: person(c.user), at: c.created_at, text: c.body.replace(/\s+/g, ' ').slice(0, 140), url: c.html_url, key: `c${c.id}` });
    }
    const tasks = (tasksOf.get(i.number) ?? []).map((t) => t.task).sort((a, b) => Number(a.done) - Number(b.done) || a.number - b.number);
    for (const t of tasksOf.get(i.number) ?? []) activity.push(...t.events);
    for (const t of tasks) for (const p of t.takers) team.set(p.login, p);
    if (i.state === 'closed') activity.push({ kind: 'done', who: person(i.user), at: i.closed_at ?? i.updated_at, text: title, url: i.html_url, key: `x${i.number}` });
    activity.sort((a, b) => b.at.localeCompare(a.at));
    out.push({
      number: i.number, title, url: i.html_url, problem,
      subgoal: field(f, 'sub-goal', 'subgoal').trim(), step: field(f, 'step').trim() || null,
      summary: field(f, 'what will it do?'), why: field(f, 'why it matters'),
      stage: i.state === 'closed' ? 'done' : STAGES[field(f, 'stage').trim().toLowerCase()] ?? 'idea',
      lookingFor: field(f, 'looking for').split('\n').map((s) => s.replace(/^[-*]\s*/, '').trim()).filter(Boolean),
      links: [...field(f, 'links').matchAll(/https?:\/\/[^\s)>\]"'<]+/g)].map((m) => m[0]),
      author: person(i.user), team: [...team.values()], tasks, updates, activity,
      createdAt: i.created_at, updatedAt: [i.updated_at, ...activity.map((a) => a.at)].sort().pop()!,
    });
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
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
