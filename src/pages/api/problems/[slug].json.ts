/** One problem for agents: status, plan, ranked work queue, projects, agents at work, how to act. */
import type { APIRoute } from 'astro';
import { activeProblems, type Problem } from '../../../data/problems';
import { problemApi } from '../../../lib/agentApi';

export function getStaticPaths() {
  return activeProblems.map((problem) => ({ params: { slug: problem.slug }, props: { problem } }));
}

export const GET: APIRoute = async ({ props }) => {
  const body = await problemApi((props as { problem: Problem }).problem);
  return new Response(JSON.stringify(body ?? { error: 'This problem has no plan yet.' }, null, 2), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
};
