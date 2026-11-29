/** Numbers for the onboarding, computed once per build and shared by every page. */
import { problems, activeProblems } from '../data/problems';
import { getProblemData } from './problemData';
import { getField } from './field';
import { buildModel, simulate, pBy, DEFAULT_SCENARIO } from './simulate';

export interface PlatformStats { problems: number; open: number; orgs: number; projects: number; example: { slug: string; title: string; chance: number } | null }

let cache: Promise<PlatformStats> | null = null;

export function getPlatformStats(): Promise<PlatformStats> {
  cache ??= (async () => {
    let orgs = 0, projects = 0;
    let example: PlatformStats['example'] = null;
    for (const p of activeProblems) {
      const d = await getProblemData(p);
      if (!d) continue;
      projects += d.projects.length;
      orgs += getField(p.slug)?.summary.totals.organisations ?? d.actors.length;
      example ??= { slug: p.slug, title: p.title, chance: pBy(simulate(buildModel(d), DEFAULT_SCENARIO), 2050) };
    }
    return { problems: problems.length, open: activeProblems.length, orgs, projects, example };
  })();
  return cache;
}
