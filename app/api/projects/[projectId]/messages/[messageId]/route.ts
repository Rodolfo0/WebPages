import { env } from 'cloudflare:workers';
import { handleDeleteMessage, handleGetMessage, handleUpdateMessage } from '@/resources/messages/server';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ projectId: string; messageId: string }> };

export async function GET(request: Request, context: RouteContext) {
  const { projectId, messageId } = await context.params;
  return handleGetMessage(request, env, projectId, messageId);
}

export async function PATCH(request: Request, context: RouteContext) {
  const { projectId, messageId } = await context.params;
  return handleUpdateMessage(request, env, projectId, messageId);
}

export async function DELETE(request: Request, context: RouteContext) {
  const { projectId, messageId } = await context.params;
  return handleDeleteMessage(request, env, projectId, messageId);
}
