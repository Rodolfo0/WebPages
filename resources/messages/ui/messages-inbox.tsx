'use client';

import { Alert, Anchor, Badge, Button, Group, Loader, Modal, Stack, Tabs, Text, Title } from '@mantine/core';
import { Archive, ArrowLeft, Inbox, MailOpen, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useReducer, useRef, useState } from 'react';
import type {
  InboxPage,
  InboxView,
  MessageAction,
  MessageDetail,
  MessageStatus,
  MessageSummary,
} from '../domain/inbox';
import { type InboxProblem, inboxReducer, initialInboxState, listKey } from './messages-inbox-state';
import styles from './messages-inbox.module.css';

type ApiError = { error?: string; message?: string };
type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; problem: InboxProblem };

const EMPTY_TEXT: Record<InboxView, string> = {
  inbox: 'Todavía no hay mensajes en la bandeja.',
  unread: 'No tienes mensajes sin leer.',
  archived: 'No hay mensajes archivados.',
};

const ACTION_DONE: Record<MessageAction, string> = {
  mark_read: 'Mensaje marcado como leído.',
  archive: 'Mensaje archivado.',
  restore: 'Mensaje devuelto a la bandeja.',
};

const UNREADABLE = 'El contenido de este mensaje no se puede mostrar.';

async function callApi<T>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, { cache: 'no-store', ...init });
    const body = await response.json() as T & ApiError;
    if (response.ok) return { ok: true, data: body };
    const kind = response.status === 401 ? 'session' : response.status === 404 ? 'denied' : 'failed';
    return {
      ok: false,
      status: response.status,
      problem: {
        kind,
        message: kind === 'session'
          ? 'Inicia sesión para consultar los mensajes.'
          : body.message ?? 'No se pudo completar la operación.',
      },
    };
  } catch {
    return { ok: false, status: 0, problem: { kind: 'failed', message: 'No se pudo conectar con el servidor. Inténtalo de nuevo.' } };
  }
}

function formatDate(value: string, dateStyle: 'medium' | 'long') {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Fecha no disponible';
  return new Intl.DateTimeFormat('es-MX', { dateStyle, timeStyle: 'short' }).format(date);
}

function mailtoHref(email: string) {
  return `mailto:${encodeURIComponent(email).replace('%40', '@')}`;
}

/** Private inbox of one project. The server decides access; `canManage` only hides controls. */
export default function MessagesInbox({ projectId, showProjectName = false }: {
  projectId: string;
  /** For projects the selector cannot show. */
  showProjectName?: boolean;
}) {
  const [state, dispatch] = useReducer(inboxReducer, initialInboxState);
  const [busy, setBusy] = useState(false);
  const [toDelete, setToDelete] = useState<MessageSummary | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const listRef = useRef<HTMLElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const openedId = useRef<string | null>(null);

  const { view, reload, page, selected, detail, problem } = state;
  const baseUrl = `/api/projects/${encodeURIComponent(projectId)}/messages`;
  const selectedId = selected?.id ?? null;
  const canManage = page?.canManage ?? false;

  useEffect(() => {
    let active = true;
    const list = listKey({ view, reload });
    void callApi<InboxPage>(`${baseUrl}?view=${view}`).then((result) => {
      if (!active) return;
      dispatch(result.ok
        ? { type: 'loaded', list, page: result.data }
        : { type: 'loadFailed', list, problem: result.problem });
    });
    return () => { active = false; };
  }, [baseUrl, view, reload]);

  // Opening moves focus to the message; closing returns it to the row, or to the list if it is gone.
  useEffect(() => {
    const previous = openedId.current;
    openedId.current = selectedId;
    if (selectedId) {
      detailRef.current?.focus();
    } else if (previous) {
      const rows = [...listRef.current?.querySelectorAll<HTMLElement>('[data-message-id]') ?? []];
      (rows.find((row) => row.dataset.messageId === previous) ?? listRef.current)?.focus();
    }
  }, [selectedId]);

  const messageUrl = (id: string) => `${baseUrl}/${encodeURIComponent(id)}`;

  /** The session ended, or the message or the access to it is gone: what is on screen is stale. */
  function handleLoss(result: { status: number; problem: InboxProblem }) {
    if (result.status === 401) {
      dispatch({ type: 'problem', problem: result.problem });
      return true;
    }
    if (result.status === 404) {
      setAnnouncement('El mensaje ya no está disponible.');
      dispatch({ type: 'reload' });
      return true;
    }
    return false;
  }

  async function loadMore() {
    if (!page?.nextCursor || state.loadingMore) return;
    const list = listKey(state);
    dispatch({ type: 'loadMore' });
    const result = await callApi<InboxPage>(`${baseUrl}?view=${view}&cursor=${encodeURIComponent(page.nextCursor)}`);
    dispatch(result.ok
      ? { type: 'moreLoaded', list, page: result.data }
      : { type: 'moreFailed', list, problem: result.problem });
  }

  async function openMessage(message: MessageSummary) {
    setAnnouncement('');
    dispatch({ type: 'open', message });
    const result = await callApi<{ message: MessageDetail }>(messageUrl(message.id));
    if (!result.ok) {
      // Ignore the answer of a message that is no longer the open one.
      if (openedId.current === message.id && !handleLoss(result)) {
        dispatch({ type: 'detailFailed', id: message.id, message: result.problem.message });
      }
      return;
    }
    if (openedId.current !== message.id) return;
    dispatch({ type: 'detailLoaded', detail: result.data.message });

    if (canManage && result.data.message.status === 'unread') {
      const read = await sendAction(message.id, 'mark_read');
      // Reading must not fail because of this; the explicit button stays available.
      if (read.ok) dispatch({ type: 'status', ...read.data.message });
    }
  }

  function sendAction(id: string, action: MessageAction) {
    return callApi<{ message: { id: string; status: MessageStatus } }>(messageUrl(id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
  }

  async function runAction(message: MessageSummary, action: MessageAction) {
    if (busy) return;
    setBusy(true);
    setAnnouncement('');
    dispatch({ type: 'problem', problem: null });
    const result = await sendAction(message.id, action);
    setBusy(false);
    if (result.ok) {
      dispatch({ type: 'status', ...result.data.message });
      setAnnouncement(ACTION_DONE[action]);
    } else if (!handleLoss(result)) {
      dispatch({ type: 'problem', problem: result.problem });
    }
  }

  async function confirmDelete() {
    if (!toDelete || busy) return;
    setBusy(true);
    setDeleteError('');
    const result = await callApi<{ deleted: true }>(messageUrl(toDelete.id), { method: 'DELETE' });
    setBusy(false);
    if (result.ok) {
      dispatch({ type: 'deleted', id: toDelete.id });
      setAnnouncement('Mensaje eliminado.');
      setToDelete(null);
    } else if (handleLoss(result)) {
      setToDelete(null);
    } else {
      setDeleteError(result.problem.message);
    }
  }

  const counts = page?.counts;
  const blocked = problem?.kind === 'session' || problem?.kind === 'denied';

  return (
    <>
      <div className={styles.inbox}>
        {showProjectName && page && <Text c="var(--muted)">{page.project.name}</Text>}

        <div aria-live="polite" role="status" className="sr-only">{announcement}</div>

        {problem && (
          <Alert
            color="red"
            role="alert"
            title={problem.kind === 'denied' ? 'Bandeja no disponible' : 'No se pudo completar la solicitud'}
          >
            <Stack gap="sm" align="flex-start">
              <Text size="sm">
                {problem.kind === 'denied'
                  ? 'El proyecto no existe o no tienes permiso para ver sus mensajes.'
                  : problem.message}
              </Text>
              {problem.kind === 'session' && <Button component="a" href="/">Iniciar sesión</Button>}
              {problem.kind === 'failed' && !page && (
                <Button variant="default" onClick={() => dispatch({ type: 'reload' })}>Reintentar</Button>
              )}
            </Stack>
          </Alert>
        )}

        {!blocked && (
          <Tabs
            value={view}
            onChange={(value) => {
              setAnnouncement('');
              if (value) dispatch({ type: 'view', view: value as InboxView });
            }}
          >
            <Tabs.List className={styles.tabs}>
              <Tabs.Tab px="xs" value="inbox">Bandeja{counts ? ` (${counts.unread + counts.read})` : ''}</Tabs.Tab>
              <Tabs.Tab px="xs" value="unread">No leídos{counts ? ` (${counts.unread})` : ''}</Tabs.Tab>
              <Tabs.Tab px="xs" value="archived">Archivados{counts ? ` (${counts.archived})` : ''}</Tabs.Tab>
            </Tabs.List>

            <Tabs.Panel value={view} pt="md">
              {state.loading ? (
                <div className={styles.centered} role="status" aria-label="Cargando mensajes"><Loader /></div>
              ) : page && (
                <div className={styles.layout} data-open={selected ? 'true' : 'false'}>
                  <section ref={listRef} tabIndex={-1} aria-label="Lista de mensajes" className={styles.list}>
                    {page.messages.length === 0 && !page.nextCursor && (
                      <div className={styles.centered}>
                        <Inbox size={26} strokeWidth={1.7} aria-hidden="true" />
                        <Text c="var(--muted)">{EMPTY_TEXT[view]}</Text>
                      </div>
                    )}
                    {page.messages.length > 0 && (
                      <ul className={styles.rows}>
                        {page.messages.map((message) => (
                          <li key={message.id}>
                            <button
                              type="button"
                              className={styles.row}
                              data-message-id={message.id}
                              data-unread={message.status === 'unread'}
                              aria-current={message.id === selectedId ? 'true' : undefined}
                              onClick={() => void openMessage(message)}
                            >
                              <span className={styles.rowTop}>
                                <span className={styles.sender}>{message.content?.name ?? 'Mensaje no legible'}</span>
                                {message.status === 'unread' && <Badge size="sm" component="span">Nuevo</Badge>}
                              </span>
                              <span className={styles.excerpt}>{message.content?.excerpt ?? UNREADABLE}</span>
                              <time className={styles.date} dateTime={message.createdAt}>{formatDate(message.createdAt, 'medium')}</time>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {page.nextCursor && (
                      <div className={styles.more}>
                        <Button variant="default" loading={state.loadingMore} onClick={() => void loadMore()}>Cargar más</Button>
                      </div>
                    )}
                  </section>

                  <section ref={detailRef} tabIndex={-1} aria-label="Mensaje abierto" className={styles.detail}>
                    {!selected ? (
                      <div className={styles.centered}><Text c="var(--muted)">Elige un mensaje para leerlo.</Text></div>
                    ) : (
                      <>
                        <Button
                          className={styles.backToList}
                          variant="default"
                          size="sm"
                          leftSection={<ArrowLeft size={16} aria-hidden="true" />}
                          onClick={() => dispatch({ type: 'close' })}
                        >
                          Volver a la lista
                        </Button>

                        {state.detailError ? (
                          <Alert color="red" role="alert">
                            <Stack gap="sm" align="flex-start">
                              <Text size="sm">{state.detailError}</Text>
                              <Button variant="default" onClick={() => void openMessage(selected)}>Reintentar</Button>
                            </Stack>
                          </Alert>
                        ) : !detail ? (
                          <div className={styles.centered} role="status" aria-label="Cargando mensaje"><Loader /></div>
                        ) : (
                          <article className={styles.message}>
                            <header>
                              <Title order={2} className={styles.messageTitle}>{detail.content?.name ?? 'Mensaje no legible'}</Title>
                              {detail.content && (
                                <Anchor href={mailtoHref(detail.content.email)} className={styles.email}>{detail.content.email}</Anchor>
                              )}
                              <Text size="sm" c="var(--muted)">
                                <time dateTime={detail.createdAt}>{formatDate(detail.createdAt, 'long')}</time>
                              </Text>
                            </header>
                            <p className={styles.body}>{detail.content?.message ?? UNREADABLE}</p>
                            {canManage && (
                              <Group gap="xs">
                                {detail.status === 'unread' && (
                                  <Button variant="default" disabled={busy} leftSection={<MailOpen size={16} aria-hidden="true" />} onClick={() => void runAction(selected, 'mark_read')}>
                                    Marcar como leído
                                  </Button>
                                )}
                                {detail.status === 'archived' ? (
                                  <Button variant="default" disabled={busy} leftSection={<RotateCcw size={16} aria-hidden="true" />} onClick={() => void runAction(selected, 'restore')}>
                                    Devolver a la bandeja
                                  </Button>
                                ) : (
                                  <Button variant="default" disabled={busy} leftSection={<Archive size={16} aria-hidden="true" />} onClick={() => void runAction(selected, 'archive')}>
                                    Archivar
                                  </Button>
                                )}
                                <Button
                                  color="red"
                                  variant="light"
                                  disabled={busy}
                                  leftSection={<Trash2 size={16} aria-hidden="true" />}
                                  onClick={() => { setDeleteError(''); setToDelete(selected); }}
                                >
                                  Eliminar
                                </Button>
                              </Group>
                            )}
                          </article>
                        )}
                      </>
                    )}
                  </section>
                </div>
              )}
            </Tabs.Panel>
          </Tabs>
        )}
      </div>

      <Modal opened={toDelete !== null} onClose={() => setToDelete(null)} title="Eliminar mensaje" centered radius="lg">
        <Stack gap="md">
          {deleteError && <Alert color="red" role="alert">{deleteError}</Alert>}
          <Text>
            ¿Eliminar el mensaje{toDelete?.content ? <> de <strong>{toDelete.content.name}</strong></> : ''}? Esta acción no se puede deshacer.
          </Text>
          <Group justify="flex-end" mt="sm">
            <Button variant="default" onClick={() => setToDelete(null)}>Cancelar</Button>
            <Button color="red" loading={busy} onClick={() => void confirmDelete()}>Eliminar mensaje</Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
