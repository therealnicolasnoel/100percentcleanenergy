/**
 * Projects people run on the platform, read from GitHub issues at build time.
 * Parsing lives in community-core.ts (shared with the browser, which keeps pages
 * live between builds: see live.ts). Every issue or comment event also rebuilds the
 * site (deploy.yml). Fetching never fails the build: without network the site
 * simply shows no projects.
 *
 * COMMUNITY_FIXTURE=path/to/file.json reads the same shapes from a file instead
 * ({ issues: [...], comments: [...] or { "<number>": [...] } }); COMMUNITY_OFFLINE=1
 * skips GitHub.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { site } from '../site.config';
import { parse, slimIssue, slimComment, type Raw, type RawIssue, type RawComment, type CommunityProject } from './community-core';

export * from './community-core';

const API = 'https://api.github.com';
const empty = (): Raw => ({ issues: [], comments: [], at: new Date().toISOString() });

async function pages<T>(path: string, token: string | undefined, max = 10): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= max; page++) {
    const res = await fetch(`${API}${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`, {
      headers: {
        Accept: 'application/vnd.github.full+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'keystone-reports-site',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!res.ok) throw new Error(`GitHub ${res.status} for ${path}`);
    const batch = (await res.json()) as T[];
    out.push(...batch);
    if (batch.length < 100) break;
  }
  return out;
}

async function load(): Promise<Raw> {
  const at = new Date().toISOString();
  const fixture = process.env.COMMUNITY_FIXTURE;
  if (fixture) {
    const f = fixture.startsWith('/') ? fixture : join(process.cwd(), fixture);
    if (!existsSync(f)) { console.warn(`[community] COMMUNITY_FIXTURE ${f} not found`); return empty(); }
    const j = JSON.parse(readFileSync(f, 'utf8'));
    const comments: RawComment[] = Array.isArray(j.comments)
      ? j.comments.map((c: RawComment) => slimComment(c))
      : Object.entries(j.comments ?? {}).flatMap(([n, cs]) => (cs as RawComment[]).map((c) => slimComment(c, Number(n))));
    return { issues: (j.issues as RawIssue[]).map(slimIssue), comments, at: j.at ?? at };
  }
  if (process.env.COMMUNITY_OFFLINE) return empty();
  const token = process.env.GITHUB_TOKEN || undefined;
  const repo = `/repos/${site.repo}`;
  const [projects, tasks] = await Promise.all([
    pages<RawIssue>(`${repo}/issues?labels=project&state=all`, token),
    pages<RawIssue>(`${repo}/issues?labels=task&state=all`, token),
  ]);
  const issues = [...projects, ...tasks].filter((i) => !i.pull_request);
  const comments = (await Promise.all(issues.map(async (i) => (await pages<RawComment>(`${repo}/issues/${i.number}/comments`, token, 3)).map((c) => slimComment(c, i.number))))).flat();
  return { issues: issues.map(slimIssue), comments, at };
}

let cache: Promise<Raw> | null = null;

/** Every project and task issue with its comments. Fetched once per build. */
export function getCommunityRaw(): Promise<Raw> {
  cache ??= load().catch((e) => {
    console.warn(`[community] projects not loaded: ${e instanceof Error ? e.message : e}. The site builds without them.`);
    return empty();
  });
  return cache;
}

export async function getCommunity(): Promise<CommunityProject[]> {
  return parse(await getCommunityRaw());
}

export async function getCommunityFor(slug: string): Promise<CommunityProject[]> {
  return (await getCommunity()).filter((p) => p.problem === slug);
}
