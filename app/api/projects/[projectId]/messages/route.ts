import { env } from 'cloudflare:workers';
import { handleListMessages } from '@/resources/messages/server';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ projectId: string }> };

export async function GET(request: Request, context: RouteContext) {
  const { projectId } = await context.params;
  return handleListMessages(request, env, projectId);
}
