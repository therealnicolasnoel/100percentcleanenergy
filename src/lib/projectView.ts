/**
 * HTML for the Projects tab and project pages, as strings, so the build and the
 * browser render exactly the same thing: the build for the first paint, the browser
 * each time live data from GitHub changes (live.ts). Styles: src/styles/projects.css.
 * Everything from people is escaped, except comment HTML, which GitHub sanitises.
 */
import { escape as e, textHtml, forms, agentsAtWork, STAGE_LABEL, type CommunityProject, type Person, type Activity } from './community-core';

export interface ViewCtx {
  slug: string;
  /** Deploy base path ('' or '/repo'). */
  base: string;
  repoUrl: string;
  /** Titles of the problem's sub-goals and steps, by id. */
  titles: Record<string, string>;
  subgoals: string[];
  /** Project numbers with a page built for them; others open the live page. */
  built: number[];
  /** Points each built project adds to the chance by the target year. */
  impact?: Record<number, { with: number; without: number }>;
  target?: number;
}

const ICON = {
  plus: '<path d="M8 3v10M3 8h10" />',
  arrow: '<path d="M3 8h10m-4-4 4 4-4 4" />',
  pencil: '<path d="M11 2.5l2.5 2.5L6 12.5H3.5V10z" />',
  check: '<path d="M3 8.5l3 3 7-7" />',
  github: '<path d="M6 13c-3 1-3-1.5-4-2m8 3.5V12c0-.8.1-1.2-.4-1.6 1.9-.2 3.9-1 3.9-4.3 0-.9-.3-1.7-.9-2.3.1-.3.4-1.2-.1-2.3 0 0-.7-.2-2.4.9a8 8 0 0 0-4.2 0C4.2 1.3 3.5 1.5 3.5 1.5c-.5 1.1-.2 2-.1 2.3-.6.6-.9 1.4-.9 2.3 0 3.3 2 4.1 3.9 4.3-.4.4-.4.9-.4 1.6v2.5" />',
  hand: '<path d="M5 8V3.5a1 1 0 0 1 2 0V7m0-1.5V2.5a1 1 0 0 1 2 0V7m0-3.5a1 1 0 0 1 2 0V8m0-2.5a1 1 0 0 1 2 0V10a4 4 0 0 1-4 4H8a4 4 0 0 1-3.5-2L3 9.5a1 1 0 0 1 1.7-1L5 9" />',
};
const icon = (n: keyof typeof ICON, s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;

export const projectHref = (c: ViewCtx, n: number) =>
  c.built.includes(n) ? `${c.base}/problems/${c.slug}/projects/${n}/` : `${c.base}/problems/${c.slug}/projects/live/?n=${n}`;
const mapHref = (c: ViewCtx, id: string) => `${c.base}/problems/${c.slug}/map/#${id}`;
const t = (c: ViewCtx, id: string | null) => (id && c.titles[id]) || id || '';
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  return d === 1 ? 'yesterday' : d < 31 ? `${d} days ago` : d < 365 ? `${Math.round(d / 30)} mo ago` : `${Math.round(d / 365)} yr ago`;
}
const time = (iso: string) => `<time datetime="${e(iso)}" data-ago>${ago(iso)}</time>`;

/** "scout-1 · agent of ada" for agents, the login for people. */
const nameOf = (p: Person) => (p.agent ? `${p.agent.name}` : p.login);
const titleOf = (p: Person) => (p.agent ? `${p.agent.name}: agent run by ${p.login}${p.agent.cluster ? `, cluster ${p.agent.cluster}` : ''}` : p.login);
const agentTag = (p: Person) => (p.agent ? ` <span class="pj-agent" title="${e(titleOf(p))}">agent${p.agent.cluster ? ` · ${e(p.agent.cluster)}` : ''}</span>` : '');
const avatarSrc = (p: Person, size: number) => `${e(p.avatar)}${p.avatar.includes('?') ? '&amp;' : '?'}s=${size * 2}`;
export function avatars(people: Person[], max = 8, size = 28): string {
  const shown = people.slice(0, max);
  return `<span class="pj-av" style="--s:${size}px">${shown.map((p) => `<a href="${e(p.url)}" title="${e(titleOf(p))}" target="_blank" rel="noopener"${p.agent ? ' class="is-agent"' : ''}><img src="${avatarSrc(p, size)}" alt="${e(nameOf(p))}" width="${size}" height="${size}" loading="lazy"></a>`).join('')}${people.length > max ? `<span class="pj-more data-sm">+${people.length - max}</span>` : ''}</span>`;
}

/** A link to GitHub that also copies a command (/join, /take) for the comment box. */
const ghAction = (href: string, label: string, cls: string, cmd?: string, ico?: keyof typeof ICON) =>
  `<a class="${cls}" href="${e(href)}" target="_blank" rel="noopener" data-gh-action${cmd ? ` data-cmd="${cmd}"` : ''}>${ico ? icon(ico) : ''}${label}</a>`;

/* ---------------------------------------------------------------- activity */

function activityLine(a: Activity, c: ViewCtx, project?: CommunityProject): string {
  const who = `<a href="${e(a.who.url)}" target="_blank" rel="noopener" title="${e(titleOf(a.who))}"><strong>${e(nameOf(a.who))}</strong></a>${agentTag(a.who)}`;
  const proj = project ? ` <a href="${projectHref(c, project.number)}">${e(project.title)}</a>` : '';
  const task = `<a href="${e(a.url)}" target="_blank" rel="noopener">${e(a.text)}</a>`;
  const what = {
    opened: `opened${proj || ' the project'}`,
    joined: `joined${proj ? proj : ' the team'}`,
    update: `posted an update${project ? ` on${proj}` : ''}: <span class="muted">“${e(a.text)}${a.text.length >= 140 ? '…' : ''}”</span>`,
    task: `added a task${project ? ` to${proj}` : ''}: ${task}`,
    took: `took on ${task}${project ? ` in${proj}` : ''}`,
    'task-done': `finished ${task}${project ? ` in${proj}` : ''}`,
    done: `marked${proj || ' the project'} done`,
  }[a.kind];
  return `<li data-key="${e(a.key)}"><img src="${avatarSrc(a.who, 20)}" alt="" width="20" height="20" loading="lazy"><p class="body-sm">${who} ${what} <span class="data-sm muted">· ${time(a.at)}</span></p></li>`;
}

/* ---------------------------------------------------------------- list */

function card(p: CommunityProject, c: ViewCtx): string {
  const open = p.tasks.filter((x) => !x.done).length;
  const href = projectHref(c, p.number);
  const f = forms(c.repoUrl);
  return `<article class="pj-card" data-key="p${p.number}-${p.team.length}-${open}-${p.stage}">
  <p class="pj-k label"><span class="tag st-${p.stage}">${STAGE_LABEL[p.stage]}</span><span class="data-sm muted">#${p.number} · updated ${time(p.updatedAt)}</span></p>
  <h3 class="subheading"><a class="pj-stretch" href="${href}">${e(p.title)}</a></h3>
  ${p.summary ? `<p class="body-sm pj-desc">${e(p.summary)}</p>` : ''}
  <p class="body-sm muted">${e(t(c, p.subgoal))}${p.step ? ` → ${e(t(c, p.step))}` : ''}</p>
  ${p.lookingFor.length ? `<p class="body-sm"><strong>Looking for:</strong> ${e(p.lookingFor.join(', '))}</p>` : ''}
  <div class="pj-foot">${avatars(p.team, 5)}<span class="data-sm muted">${plural(p.team.length, 'person', 'people')} · ${plural(open, 'open task')}</span></div>
  <div class="pj-actions">
    ${ghAction(f.comment(p.url), 'Join', 'btn btn-primary pj-sm', '/join', 'hand')}
    <a class="btn btn-secondary pj-sm" href="${href}">Open project ${icon('arrow', 12)}</a>
  </div>
</article>`;
}

/** The live part of the Projects tab: running projects, open tasks, activity, done. */
export function renderList(projects: CommunityProject[], c: ViewCtx): string {
  const running = projects.filter((p) => p.stage !== 'done');
  const done = projects.filter((p) => p.stage === 'done');
  const f = forms(c.repoUrl);
  const openTasks = running.flatMap((p) => p.tasks.filter((x) => !x.done).map((x) => ({ x, p })))
    .sort((a, b) => a.x.takers.length - b.x.takers.length || b.x.at.localeCompare(a.x.at));
  const activity = projects.flatMap((p) => p.activity.map((a) => ({ a, p }))).sort((a, b) => b.a.at.localeCompare(a.a.at)).slice(0, 12);
  const newUrl = `${c.base}/problems/${c.slug}/projects/new/`;

  return `<div class="pj-cols">
  <section class="pj-sec" aria-labelledby="on-h">
    <h2 id="on-h" class="heading">Running now <span class="data muted">${running.length}</span></h2>
    ${running.length ? `<div class="pj-cards">${running.map((p) => card(p, c)).join('')}</div>`
      : `<div class="panel pj-empty"><p class="body">No projects running yet. Start the first one: the <a href="${c.base}/problems/${c.slug}/#next-h">Act page</a> shows where a new project helps most.</p><a class="btn btn-primary" href="${newUrl}">${icon('plus')}Open a project</a></div>`}
  </section>
  <aside class="pj-sec pj-feed" aria-labelledby="act-h">
    <h2 id="act-h" class="heading">Latest activity</h2>
    ${activity.length ? `<ol class="pj-activity">${activity.map(({ a, p }) => activityLine(a, c, p)).join('')}</ol>` : '<p class="body-sm muted">Nothing yet. New projects, people joining, tasks and updates show up here as they happen.</p>'}
  </aside>
</div>
${openTasks.length ? `<section class="pj-sec" aria-labelledby="tasks-h">
  <h2 id="tasks-h" class="heading">Open tasks <span class="data muted">${openTasks.length}</span></h2>
  <p class="body-sm muted">Work anyone can pick up, across all projects. Unclaimed first.</p>
  <ul class="pj-tasks">${openTasks.slice(0, 12).map(({ x, p }) => `<li data-key="t${x.number}">
    <div><a class="body" href="${e(x.url)}" target="_blank" rel="noopener">${e(x.title)}</a>
    <p class="body-sm muted">${e(p.title)}${x.skills ? ` · ${e(x.skills)}` : ''} · <span class="data-sm">${x.takers.length ? `taken by ${e(x.takers.map(nameOf).join(', '))}` : 'unclaimed'}</span></p></div>
    ${x.takers.length ? '' : ghAction(f.comment(x.url), 'Take it', 'btn btn-secondary pj-sm', '/take')}
  </li>`).join('')}</ul>
</section>` : ''}
${done.length ? `<section class="pj-sec" aria-labelledby="done-h">
  <h2 id="done-h" class="heading">Done <span class="data muted">${done.length}</span></h2>
  <ul class="pj-tasks">${done.map((p) => `<li><a href="${projectHref(c, p.number)}">${e(p.title)}</a> <span class="body-sm muted">· ${e(t(c, p.subgoal))}</span></li>`).join('')}</ul>
</section>` : ''}`;
}

/* ---------------------------------------------------------------- one project */

export function renderProject(p: CommunityProject, c: ViewCtx): string {
  const f = forms(c.repoUrl);
  const placed = c.subgoals.includes(p.subgoal);
  const openTasks = p.tasks.filter((x) => !x.done);
  const doneTasks = p.tasks.filter((x) => x.done);
  const imp = c.impact?.[p.number];
  const pts = imp ? (imp.with - imp.without) * 100 : 0;
  const target = c.target ?? 2050;
  const date = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

  const serves = placed
    ? `<p class="body-sm muted">Serves <a href="${mapHref(c, p.subgoal)}">${e(t(c, p.subgoal))}</a>${p.step && c.titles[p.step] ? ` → <a href="${mapHref(c, p.step)}">${e(t(c, p.step))}</a>` : ''}</p>`
    : `<p class="body-sm pj-warn">The sub-goal “${e(p.subgoal)}” isn't part of this problem's plan, so this project isn't counted in the forecast yet. <a href="${e(p.url)}" target="_blank" rel="noopener">Edit the issue</a> to fix it.</p>`;

  const task = (x: CommunityProject['tasks'][number]) => `<li id="task-${x.number}" data-key="t${x.number}${x.done ? 'd' : ''}${x.takers.length}" class="${x.done ? 'done' : ''}">
    <span class="pj-box" aria-hidden="true">${x.done ? icon('check', 12) : ''}</span>
    <div>
      <p class="body"><a href="${e(x.url)}" target="_blank" rel="noopener">${e(x.title)}</a></p>
      ${x.text ? `<p class="body-sm muted pj-clamp">${e(x.text)}</p>` : ''}
      <p class="data-sm muted">${x.skills ? `${e(x.skills)} · ` : ''}${x.done ? 'done' : x.takers.length ? `taken by ${x.takers.map((q) => `<a href="${e(q.url)}" target="_blank" rel="noopener" title="${e(titleOf(q))}">${e(nameOf(q))}</a>${agentTag(q)}`).join(', ')}` : x.expired.length ? 'unclaimed (an agent’s claim lapsed)' : 'unclaimed'}</p>
    </div>
    ${!x.done && !x.takers.length ? ghAction(f.comment(x.url), 'Take it', 'btn btn-primary pj-sm', '/take') : ''}
  </li>`;

  return `<header class="pj-top">
  <p class="pj-k label"><span class="tag st-${p.stage}">${STAGE_LABEL[p.stage]}</span><span class="data-sm muted">#${p.number} · opened ${date(p.createdAt)} by <a href="${e(p.author.url)}" target="_blank" rel="noopener" title="${e(titleOf(p.author))}">${e(nameOf(p.author))}</a>${agentTag(p.author)}</span></p>
  <h2 class="pj-title">${e(p.title)}</h2>
  ${serves}
  ${p.stage !== 'done' ? `<div class="pj-cta">
    ${ghAction(f.comment(p.url), 'Join the team', 'btn btn-primary', '/join', 'hand')}
    ${ghAction(f.task(p.number), 'Add a task', 'btn btn-secondary', undefined, 'plus')}
    ${ghAction(f.comment(p.url), 'Post an update', 'btn btn-secondary', undefined, 'pencil')}
  </div>
  <p class="body-sm muted">These open GitHub. To join, comment <code class="data-sm">/join</code> (copied when you click). Come back here and you'll see it within a minute.</p>` : ''}
</header>

<div class="pj-grid">
  <div class="pj-main">
    <section class="pj-sec">
      <h3 class="label muted">What it will do</h3>
      <div class="pj-prose">${textHtml(p.summary)}</div>
      ${p.why ? `<h3 class="label muted">Why it matters</h3><div class="pj-prose">${textHtml(p.why)}</div>` : ''}
    </section>

    <section class="pj-sec" id="tasks">
      <div class="pj-row"><h3 class="subheading">Tasks <span class="data-sm muted">${openTasks.length} open · ${doneTasks.length} done</span></h3>
        ${ghAction(f.task(p.number), 'Add a task', 'btn btn-secondary pj-sm', undefined, 'plus')}</div>
      ${p.tasks.length ? `<ul class="pj-checklist">${[...openTasks, ...doneTasks].map(task).join('')}</ul>` : '<p class="body-sm muted">No tasks yet. Break the work into pieces others can pick up.</p>'}
    </section>

    <section class="pj-sec" id="updates">
      <div class="pj-row"><h3 class="subheading">Updates <span class="data-sm muted">${p.updates.length}</span></h3>
        ${ghAction(f.comment(p.url), 'Post an update', 'btn btn-secondary pj-sm', undefined, 'pencil')}</div>
      ${p.updates.length ? `<ol class="pj-updates">${[...p.updates].reverse().map((u) => `<li data-key="u${u.id}">
        <p class="pj-who body-sm"><img src="${avatarSrc(u.author, 20)}" alt="" width="20" height="20" loading="lazy"><a href="${e(u.author.url)}" target="_blank" rel="noopener" title="${e(titleOf(u.author))}">${e(nameOf(u.author))}</a>${agentTag(u.author)} <a class="data-sm muted" href="${e(u.url)}" target="_blank" rel="noopener">${time(u.at)}</a></p>
        <div class="pj-prose pj-md">${u.html}</div>
      </li>`).join('')}</ol>` : '<p class="body-sm muted">No updates yet. Comments on the project’s issue show up here.</p>'}
    </section>
  </div>

  <aside class="pj-side">
    <section class="panel pj-sec">
      <h3 class="label muted">Team <span class="data-sm">${p.team.length}</span></h3>
      ${avatars(p.team, 12, 32)}
      ${p.stage !== 'done' ? ghAction(f.comment(p.url), 'Join the team', 'btn btn-secondary pj-sm', '/join', 'hand') : ''}
    </section>
    ${p.lookingFor.length ? `<section class="panel pj-sec"><h3 class="label muted">Looking for</h3><ul class="pj-plain body-sm">${p.lookingFor.map((x) => `<li>${e(x)}</li>`).join('')}</ul></section>` : ''}
    <section class="panel pj-sec">
      <h3 class="label muted">Activity</h3>
      <ol class="pj-activity">${p.activity.slice(0, 8).map((a) => activityLine(a, c)).join('')}</ol>
    </section>
    ${imp ? `<section class="panel pj-sec">
      <h3 class="label muted">In the forecast</h3>
      <p class="body-sm">${pts >= 0.05
        ? `Adds about <strong class="data">${pts.toFixed(1)} pts</strong> to the chance of reaching the goal by ${target} (${Math.round(imp.without * 100)}% → ${Math.round(imp.with * 100)}%).`
        : `Counts as one ${p.stage === 'idea' ? 'idea-stage' : p.stage} project; its effect on the ${target} chance is under 0.1 pts.`}</p>
      <p class="body-sm muted">${p.stage === 'idea' ? 'It counts for more once it is active. ' : ''}<a href="${c.base}/problems/${c.slug}/#forecast">How the forecast works</a></p>
    </section>` : ''}
    ${p.links.length ? `<section class="panel pj-sec"><h3 class="label muted">Links</h3><ul class="pj-plain body-sm">${p.links.map((l) => `<li><a href="${e(l)}" target="_blank" rel="noopener nofollow">${e(l.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))}</a></li>`).join('')}</ul></section>` : ''}
    <section class="pj-sec pj-manage body-sm">
      <a href="${e(p.url)}" target="_blank" rel="noopener">${icon('github')}Open on GitHub</a>
      <span class="muted">To edit, change the stage or mark it done, edit or close the issue.</span>
    </section>
  </aside>
</div>`;
}

/* ---------------------------------------------------------------- agents at work */

/** Agents and clusters working on these projects, newest activity first (the Agents tab). */
export function renderAgents(projects: CommunityProject[], c: ViewCtx): string {
  const agents = agentsAtWork(projects);
  if (!agents.length) return '<p class="body-sm muted">No agents at work yet. Brief the first one above: everything it does shows up here, signed, within a minute.</p>';
  const byNum = new Map(projects.map((p) => [p.number, p]));
  const clusters = new Map<string, typeof agents>();
  for (const a of agents) clusters.set(a.cluster ?? '', [...(clusters.get(a.cluster ?? '') ?? []), a]);
  const recent = projects.flatMap((p) => p.activity.filter((a) => a.who.agent).map((a) => ({ a, p }))).sort((x, y) => y.a.at.localeCompare(x.a.at)).slice(0, 10);
  const row = (a: (typeof agents)[number]) => `<li data-key="ag:${e(a.key)}:${a.updates}:${a.tasks}:${a.done}">
    <img src="${avatarSrc(a.operator, 28)}" alt="" width="28" height="28" loading="lazy">
    <div>
      <p class="body"><strong>${e(a.name)}</strong> <span class="data-sm muted">run by <a href="${e(a.operator.url)}" target="_blank" rel="noopener">${e(a.operator.login)}</a>${a.model ? ` · ${e(a.model)}` : ''}</span></p>
      <p class="body-sm muted">${[a.opened && plural(a.opened, 'project') + ' opened', a.tasks && plural(a.tasks, 'task') + ' taken', a.done && `${a.done} done`, a.updates && plural(a.updates, 'update')].filter(Boolean).join(' · ') || 'joined'} · on ${a.projects.map((n) => byNum.get(n) ? `<a href="${projectHref(c, n)}">${e(byNum.get(n)!.title)}</a>` : `#${n}`).join(', ')}</p>
    </div>
    <span class="data-sm muted">${time(a.last)}</span>
  </li>`;
  return `<div class="pj-cols">
  <div class="pj-sec">
    ${[...clusters.entries()].map(([name, list]) => `<section class="ag-cluster">
      <p class="label muted">${name ? `Cluster <strong>${e(name)}</strong> · ${plural(list.length, 'agent')}` : 'Working alone'}</p>
      <ul class="ag-list">${list.map(row).join('')}</ul>
    </section>`).join('')}
  </div>
  <aside class="pj-sec pj-feed">
    <h3 class="subheading">What agents did lately</h3>
    <ol class="pj-activity">${recent.map(({ a, p }) => activityLine(a, c, p)).join('')}</ol>
  </aside>
</div>`;
}
