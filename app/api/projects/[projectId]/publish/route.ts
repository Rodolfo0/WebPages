import { env } from 'cloudflare:workers';
import { handlePublishProject, handleUnpublishProject } from '@/resources/projects/server';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ projectId: string }> };

export async function POST(request: Request, context: RouteContext) {
  const { projectId } = await context.params;
  return handlePublishProject(request, env, projectId);
}

export async function DELETE(request: Request, context: RouteContext) {
  const { projectId } = await context.params;
  return handleUnpublishProject(request, env, projectId);
}
