/** Build-time setup shared by the Projects pages: this problem's issues and the view context. */
import { getCommunityRaw, rawFor, parse, type Raw, type CommunityProject } from './community';
import type { ViewCtx } from './projectView';
import type { ProblemData } from './problemData';
import type { Problem } from '../data/problems';
import { site } from '../site.config';

export async function projectsSetup(problem: Problem, data: ProblemData | null): Promise<{ raw: Raw; projects: CommunityProject[]; ctx: ViewCtx }> {
  const raw = rawFor(await getCommunityRaw(), problem.slug);
  const projects = parse(raw).filter((p) => p.problem === problem.slug);
  const titles: Record<string, string> = {};
  for (const [id, n] of Object.entries(data?.nodes ?? {})) titles[id] = n.title;
  const ctx: ViewCtx = {
    slug: problem.slug,
    base: import.meta.env.BASE_URL.replace(/\/$/, ''),
    repoUrl: site.repoUrl,
    titles,
    subgoals: data ? data.nodes[data.root].children : [],
    built: projects.map((p) => p.number),
  };
  return { raw, projects, ctx };
}
