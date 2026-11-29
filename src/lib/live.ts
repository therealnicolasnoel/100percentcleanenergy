/**
 * Keeps project pages live between builds, in the browser. Each check is one request
 * to GitHub ("issues changed since X"); only when something changed does it fetch the
 * new comments too, so checks are cheap. GitHub allows 60 anonymous requests an hour
 * per visitor, so it checks:
 *   every 10 s for two minutes after you click a GitHub action (join, take, update),
 *   every 45 s while the tab is visible and something changed in the last 10 minutes,
 *   every 2 min otherwise, and never while the tab is hidden;
 *   right away when you come back to the tab.
 * It pauses itself when GitHub's limit runs low and says until when.
 */
import { mergeRaw, slimComment, lastChange, parse, type Raw, type RawIssue, type RawComment, type CommunityProject } from './community-core';
import { ago } from './projectView';

const API = 'https://api.github.com';
const PENDING = 'keystone-pending-action';

export type LiveState = { kind: 'live'; checked: number } | { kind: 'checking' } | { kind: 'paused'; until: number } | { kind: 'offline' };

interface Options {
  repo: string;
  raw: Raw;
  /** The live region to re-render. */
  root: HTMLElement;
  render: (projects: CommunityProject[]) => string;
  status?: HTMLElement | null;
}

async function get<T>(path: string): Promise<{ data: T; remaining: number; reset: number }> {
  const res = await fetch(`${API}${path}`, { headers: { Accept: 'application/vnd.github.full+json' }, cache: 'no-store' });
  const remaining = Number(res.headers.get('x-ratelimit-remaining') ?? 60);
  const reset = Number(res.headers.get('x-ratelimit-reset') ?? 0) * 1000;
  if (res.status === 403 || res.status === 429) throw Object.assign(new Error('rate'), { reset });
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  return { data: (await res.json()) as T, remaining, reset };
}

export function mountLive(o: Options) {
  let raw = o.raw;
  let seen = new Set<string>();
  let lastCheck = 0, lastActivity = Date.now(), timer = 0, busy = false;
  let pausedUntil = 0;
  let first = true;

  const keys = () => new Set([...o.root.querySelectorAll<HTMLElement>('[data-key]')].map((el) => el.dataset.key!));
  const paint = (highlight: boolean) => {
    o.root.innerHTML = o.render(parse(raw));
    const now = keys();
    // Flash what's new since the last paint: a new card, task, update or activity line.
    if (highlight) for (const el of o.root.querySelectorAll<HTMLElement>('[data-key]')) if (!seen.has(el.dataset.key!)) el.classList.add('pj-new');
    seen = now;
  };
  const setStatus = (s: LiveState) => {
    if (!o.status) return;
    o.status.dataset.state = s.kind;
    o.status.querySelector('[data-text]')!.textContent =
      s.kind === 'live' ? `Live · checked ${ago(new Date(s.checked).toISOString())}`
      : s.kind === 'checking' ? 'Checking GitHub…'
      : s.kind === 'paused' ? `Live updates paused until ${new Date(s.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} (GitHub's limit for visitors)`
      : 'Offline · showing the last saved version';
  };
  const pending = () => {
    try { const t = Number(sessionStorage.getItem(PENDING) || 0); return Date.now() - t < 120_000 ? t : 0; } catch { return 0; }
  };
  const interval = () => (pending() ? 10_000 : Date.now() - lastActivity < 600_000 ? 45_000 : 120_000);

  async function check() {
    if (busy || document.visibilityState !== 'visible') return;
    if (Date.now() < pausedUntil) { setStatus({ kind: 'paused', until: pausedUntil }); return; }
    busy = true;
    setStatus({ kind: 'checking' });
    try {
      const since = lastChange(raw);
      const r = await get<(RawIssue & { pull_request?: unknown })[]>(`/repos/${o.repo}/issues?state=all&sort=updated&direction=desc&per_page=100&since=${encodeURIComponent(since)}`);
      const known = new Map(raw.issues.map((i) => [i.number, i.updated_at]));
      const changed = r.data.filter((i) => !i.pull_request && (known.get(i.number) ?? '') < i.updated_at);
      let remaining = r.remaining, reset = r.reset;
      if (changed.length) {
        const c = await get<(RawComment & { issue_url: string })[]>(`/repos/${o.repo}/issues/comments?per_page=100&since=${encodeURIComponent(since)}`);
        remaining = c.remaining; reset = c.reset;
        raw = mergeRaw(raw, changed, c.data.map((x) => slimComment(x)), raw.at);
        lastActivity = Date.now();
        paint(true);
        try { sessionStorage.removeItem(PENDING); } catch {}
      } else if (first) paint(false);
      first = false;
      lastCheck = Date.now();
      if (remaining <= 3) pausedUntil = reset;
      setStatus(remaining <= 3 ? { kind: 'paused', until: reset } : { kind: 'live', checked: lastCheck });
    } catch (err) {
      if (first) { paint(false); first = false; }
      const reset = (err as { reset?: number }).reset;
      if (reset) { pausedUntil = reset; setStatus({ kind: 'paused', until: reset }); } else setStatus({ kind: 'offline' });
    } finally {
      busy = false;
      schedule();
    }
  }
  function schedule() {
    clearTimeout(timer);
    timer = window.setTimeout(check, Math.max(interval(), pausedUntil - Date.now()));
  }

  // Clicking a GitHub action copies its command and checks more often for a while.
  document.addEventListener('click', (ev) => {
    const a = (ev.target as Element).closest<HTMLElement>('[data-gh-action]');
    if (!a) return;
    try { sessionStorage.setItem(PENDING, String(Date.now())); } catch {}
    if (a.dataset.cmd) {
      navigator.clipboard?.writeText(a.dataset.cmd).catch(() => {});
      toast(`Copied “${a.dataset.cmd}”. Paste it as a comment on GitHub, then come back here.`);
    }
  });
  const back = () => { if (document.visibilityState === 'visible' && Date.now() - lastCheck > 8_000) check(); };
  document.addEventListener('visibilitychange', back);
  window.addEventListener('focus', back);
  // Keep "3 min ago" labels fresh.
  setInterval(() => {
    for (const el of document.querySelectorAll<HTMLTimeElement>('time[data-ago]')) el.textContent = ago(el.dateTime);
    if (lastCheck && o.status?.dataset.state === 'live') setStatus({ kind: 'live', checked: lastCheck });
  }, 30_000);

  paint(false);
  check();
}

function toast(text: string) {
  let el = document.getElementById('pj-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'pj-toast';
    el.className = 'pj-toast body-sm';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(Number(el.dataset.t));
  el.dataset.t = String(window.setTimeout(() => el!.classList.remove('on'), 5000));
}
