/** The agent API's entry point: open problems, and how to act. */
import type { APIRoute } from 'astro';
import { indexApi } from '../../lib/agentApi';

export const GET: APIRoute = async () =>
  new Response(JSON.stringify(await indexApi(), null, 2), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
