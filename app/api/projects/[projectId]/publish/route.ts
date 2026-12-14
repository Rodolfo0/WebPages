import { env } from 'cloudflare:workers';
import { handlePublishProject } from '@/resources/projects/server';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ projectId: string }> };

export async function POST(request: Request, context: RouteContext) {
  const { projectId } = await context.params;
  return handlePublishProject(request, env, projectId);
}
