import { isSameOrigin, readLimitedBody, RequestBodyTooLargeError } from '../../../shared/http';
import type { AuthUser } from '../../auth';
import { type AuthBindings, withAuthUser } from '../../auth/server';
import { ProjectAccessError } from '../../projects/domain/access';
import {
  INBOX_REQUEST_MAX_BYTES,
  type MessageAction,
  parseInboxCursor,
  parseInboxView,
  parseMessageAction,
} from '../domain/inbox';
import { applyMessageAction, deleteMessage, getMessage, listMessages } from './inbox';

type InboxBindings = AuthBindings & { DB?: D1Database };

const ERRORS = {
  origin_rejected: { status: 403, message: 'La solicitud no tiene un origen válido.' },
  message_request_invalid: { status: 400, message: 'La solicitud de mensajes no es válida.' },
  payload_too_large: { status: 413, message: 'La solicitud es demasiado grande.' },
  unsupported_media_type: { status: 415, message: 'Envía la acción como JSON.' },
  messages_unavailable: { status: 503, message: 'No se pudo completar la operación de mensajes. Inténtalo de nuevo.' },
} as const;

type InboxErrorCode = keyof typeof ERRORS;

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      Pragma: 'no-cache',
      Vary: 'Cookie',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function errorResponse(code: InboxErrorCode) {
  return json({ error: code, message: ERRORS[code].message }, ERRORS[code].status);
}

/**
 * Runs an operation for the signed-in user. A missing permission, a message that does not exist and
 * a message of another project are the same 404. Any other failure is reported without its detail,
 * which could carry message content.
 */
function respondAs(
  request: Request,
  bindings: InboxBindings,
  operation: (database: D1Database, user: AuthUser) => Promise<unknown>,
) {
  const database = bindings.DB;
  if (!database) return errorResponse('messages_unavailable');
  return withAuthUser(request, bindings, async (user) => {
    try {
      const result = await operation(database, user);
      return result instanceof Response ? result : json(result);
    } catch (error) {
      if (error instanceof ProjectAccessError) {
        return json({ error: error.code, message: error.message }, error.status);
      }
      return errorResponse('messages_unavailable');
    }
  });
}

async function readAction(request: Request): Promise<MessageAction | InboxErrorCode> {
  const contentType = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') return 'unsupported_media_type';
  try {
    const body = await readLimitedBody(request, INBOX_REQUEST_MAX_BYTES);
    const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as unknown;
    return parseMessageAction(payload) ?? 'message_request_invalid';
  } catch (error) {
    return error instanceof RequestBodyTooLargeError ? 'payload_too_large' : 'message_request_invalid';
  }
}

/** `GET /api/projects/{projectId}/messages?view=&cursor=` */
export async function handleListMessages(request: Request, bindings: InboxBindings, projectId: string) {
  return respondAs(request, bindings, (database, user) => {
    const { searchParams } = new URL(request.url);
    const view = parseInboxView(searchParams.get('view'));
    const rawCursor = searchParams.get('cursor');
    const cursor = rawCursor === null ? null : parseInboxCursor(rawCursor);
    if (!view || (rawCursor !== null && !cursor)) return Promise.resolve(errorResponse('message_request_invalid'));
    return listMessages(database, user, projectId, { view, cursor });
  });
}

/** `GET /api/projects/{projectId}/messages/{messageId}` */
export async function handleGetMessage(
  request: Request,
  bindings: InboxBindings,
  projectId: string,
  messageId: string,
) {
  return respondAs(request, bindings, async (database, user) => ({
    message: await getMessage(database, user, projectId, messageId),
  }));
}

/** `PATCH /api/projects/{projectId}/messages/{messageId}` with `{ "action": … }` */
export async function handleUpdateMessage(
  request: Request,
  bindings: InboxBindings,
  projectId: string,
  messageId: string,
) {
  if (!isSameOrigin(request, true)) return errorResponse('origin_rejected');
  return respondAs(request, bindings, async (database, user) => {
    const action = await readAction(request);
    if (action in ERRORS) return errorResponse(action as InboxErrorCode);
    return {
      message: await applyMessageAction(database, user, projectId, messageId, action as MessageAction),
    };
  });
}

/** `DELETE /api/projects/{projectId}/messages/{messageId}` */
export async function handleDeleteMessage(
  request: Request,
  bindings: InboxBindings,
  projectId: string,
  messageId: string,
) {
  if (!isSameOrigin(request, true)) return errorResponse('origin_rejected');
  return respondAs(request, bindings, (database, user) => deleteMessage(database, user, projectId, messageId));
}
