// @vitest-environment jsdom

import React from 'react';
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxPage, MessageStatus, MessageSummary } from '../../domain/inbox';
import MessagesInbox from '../../ui/messages-inbox';

type Reply = { status?: number; body: unknown };
type Call = { method: string; url: string; body: unknown };

const BASE = '/api/projects/project-1/messages';

function summary(id: string, name: string, status: MessageStatus = 'unread'): MessageSummary {
  return {
    id, status, createdAt: '2026-11-26T18:00:00.000Z', formType: 'contact',
    content: { name, email: `${id}@example.test`, excerpt: `Extracto de ${name}` },
  };
}

function detail(message: MessageSummary, text = `Texto completo de ${message.content?.name}`) {
  return {
    message: {
      id: message.id, status: message.status, createdAt: message.createdAt, formType: 'contact',
      content: message.content && { name: message.content.name, email: message.content.email, message: text },
    },
  };
}

function pageOf(messages: MessageSummary[], options: Partial<InboxPage> = {}): InboxPage {
  const counts = { unread: 0, read: 0, archived: 0 };
  for (const message of messages) counts[message.status] += 1;
  return { project: { name: 'Portafolio' }, canManage: true, counts, messages, nextCursor: null, ...options };
}

const ana = summary('ana', 'Ana');
const luis = summary('luis', 'Luis', 'read');

describe('MessagesInbox', () => {
  let calls: Call[];
  let reply: (call: Call) => Reply | Promise<Reply>;

  function serve(page: InboxPage, messages: MessageSummary[] = page.messages) {
    reply = ({ method, url, body }) => {
      if (url.startsWith(`${BASE}?`)) return { body: page };
      const message = messages.find(({ id }) => url === `${BASE}/${id}`);
      if (!message) return { status: 404, body: { error: 'project_access_denied', message: 'El recurso solicitado no está disponible.' } };
      if (method === 'DELETE') return { body: { deleted: true } };
      if (method === 'PATCH') {
        const status = { mark_read: 'read', archive: 'archived', restore: 'read' }[(body as { action: string }).action];
        return { body: { message: { id: message.id, status } } };
      }
      return { body: detail(message) };
    };
  }

  const sent = (method: string) => calls.filter((call) => call.method === method);
  const renderInbox = () => render(<MantineProvider><MessagesInbox projectId="project-1" /></MantineProvider>);
  const row = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}`) });
  const openRow = async (name: string) => fireEvent.click(await row(name));
  const list = () => screen.getByRole('region', { name: 'Lista de mensajes' });
  const panel = () => screen.getByRole('region', { name: 'Mensaje abierto' });

  beforeEach(() => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false, media: query, addListener: vi.fn(), removeListener: vi.fn(),
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    calls = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const call = {
        method: init?.method ?? 'GET',
        url: String(input),
        body: typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : null,
      };
      calls.push(call);
      const { status = 200, body } = await reply(call);
      return { ok: status < 400, status, json: async () => body } as Response;
    }));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('lists messages with their counts and says in text which are new', async () => {
    serve(pageOf([ana, luis]));
    renderInbox();

    expect(within(await row('Ana')).getByText('Nuevo')).toBeInTheDocument();
    expect(within(await row('Luis')).queryByText('Nuevo')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Bandeja (2)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'No leídos (1)' })).toBeInTheDocument();
    expect(screen.queryByText('Portafolio')).not.toBeInTheDocument();
  });

  it('opens a message, moves focus to it and marks it as read', async () => {
    serve(pageOf([ana]));
    renderInbox();
    await openRow('Ana');

    expect(await screen.findByText('Texto completo de Ana')).toBeInTheDocument();
    expect(panel()).toHaveFocus();
    expect(screen.getByRole('link', { name: 'ana@example.test' })).toHaveAttribute('href', 'mailto:ana@example.test');
    expect(await screen.findByRole('tab', { name: 'No leídos (0)' })).toBeInTheDocument();
    expect(sent('PATCH')).toEqual([{ method: 'PATCH', url: `${BASE}/ana`, body: { action: 'mark_read' } }]);
    expect(screen.getByRole('tab', { name: 'Bandeja (1)' })).toBeInTheDocument();
  });

  it('does not mark a message that was already read', async () => {
    serve(pageOf([luis]));
    renderInbox();
    await openRow('Luis');
    await screen.findByText('Texto completo de Luis');
    expect(sent('PATCH')).toEqual([]);
  });

  it('never writes nor offers actions without permission to manage', async () => {
    serve(pageOf([ana], { canManage: false }));
    renderInbox();
    await openRow('Ana');

    await screen.findByText('Texto completo de Ana');
    for (const name of ['Marcar como leído', 'Archivar', 'Eliminar']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(calls.every((call) => call.method === 'GET')).toBe(true);
  });

  it('keeps the message readable and offers the button when marking it fails', async () => {
    serve(pageOf([ana]));
    const base = reply;
    reply = (call) => (call.method === 'PATCH' ? { status: 503, body: { message: 'No disponible.' } } : base(call));
    renderInbox();
    await openRow('Ana');

    expect(await screen.findByText('Texto completo de Ana')).toBeInTheDocument();
    await waitFor(() => expect(sent('PATCH')).toHaveLength(1));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Marcar como leído' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No disponible.');
  });

  it('archives a message, removes it from the list and returns focus to the list', async () => {
    serve(pageOf([luis, ana]));
    renderInbox();
    await openRow('Luis');
    fireEvent.click(await screen.findByRole('button', { name: 'Archivar' }));

    await waitFor(() => expect(within(list()).queryByText('Luis')).not.toBeInTheDocument());
    expect(screen.getByRole('tab', { name: 'Archivados (1)' })).toBeInTheDocument();
    expect(screen.getByText('Mensaje archivado.')).toBeInTheDocument();
    expect(list()).toHaveFocus();
  });

  it('restores an archived message', async () => {
    serve(pageOf([summary('eva', 'Eva', 'archived')]));
    renderInbox();
    fireEvent.click(await screen.findByRole('tab', { name: 'Archivados (1)' }));
    await openRow('Eva');
    fireEvent.click(await screen.findByRole('button', { name: 'Devolver a la bandeja' }));

    expect(await screen.findByRole('tab', { name: 'Bandeja (1)' })).toBeInTheDocument();
    expect(sent('PATCH')[0].body).toEqual({ action: 'restore' });
    expect(within(list()).queryByText('Eva')).not.toBeInTheDocument();
  });

  it('deletes only after confirmation', async () => {
    serve(pageOf([luis]));
    renderInbox();
    await openRow('Luis');
    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Eliminar mensaje' });
    expect(sent('DELETE')).toEqual([]);

    fireEvent.click(await within(dialog).findByRole('button', { name: 'Eliminar mensaje' }));
    expect(await screen.findByText('Todavía no hay mensajes en la bandeja.')).toBeInTheDocument();
    expect(sent('DELETE').map((call) => call.url)).toEqual([`${BASE}/luis`]);
  });

  it('keeps a message read in the unread view until the list is loaded again', async () => {
    serve(pageOf([ana]));
    renderInbox();
    fireEvent.click(await screen.findByRole('tab', { name: 'No leídos (1)' }));
    await openRow('Ana');

    expect(await screen.findByRole('tab', { name: 'No leídos (0)' })).toBeInTheDocument();
    expect(screen.getByText('Texto completo de Ana')).toBeInTheDocument();
    expect(await row('Ana')).toBeInTheDocument();
  });

  it('loads more messages without repeating the ones already listed', async () => {
    reply = ({ url }) => (url.includes('cursor=')
      ? { body: pageOf([luis, summary('eva', 'Eva', 'read')]) }
      : { body: pageOf([ana, luis], { nextCursor: '5000_luis' }) });
    renderInbox();
    fireEvent.click(await screen.findByRole('button', { name: 'Cargar más' }));

    await row('Eva');
    expect(within(list()).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    expect(calls.at(-1)?.url).toBe(`${BASE}?view=inbox&cursor=5000_luis`);
  });

  it('discards the late answer of a message that is no longer open', async () => {
    let finishAna: (value: Reply) => void = () => undefined;
    serve(pageOf([ana, luis]));
    const base = reply;
    reply = (call) => (call.url === `${BASE}/ana` && call.method === 'GET'
      ? new Promise((resolve) => { finishAna = resolve; })
      : base(call));
    renderInbox();
    await openRow('Ana');
    await openRow('Luis');
    await screen.findByText('Texto completo de Luis');
    await act(async () => finishAna({ body: detail(ana) }));

    expect(screen.getByText('Texto completo de Luis')).toBeInTheDocument();
    expect(screen.queryByText('Texto completo de Ana')).not.toBeInTheDocument();
    expect(sent('PATCH')).toEqual([]);
  });

  it('discards the late answer of an earlier view', async () => {
    let finishInbox: (value: Reply) => void = () => undefined;
    reply = ({ url }) => (url.endsWith('view=inbox')
      ? new Promise((resolve) => { finishInbox = resolve; })
      : { body: pageOf([summary('eva', 'Eva', 'archived')]) });
    renderInbox();
    fireEvent.click(screen.getByRole('tab', { name: 'Archivados' }));
    await row('Eva');
    await act(async () => finishInbox({ body: pageOf([ana]) }));

    expect(within(list()).getByText('Eva')).toBeInTheDocument();
    expect(within(list()).queryByText('Ana')).not.toBeInTheDocument();
  });

  it('reloads the list when the open message no longer exists', async () => {
    serve(pageOf([ana]), []);
    renderInbox();
    await openRow('Ana');

    await waitFor(() => expect(calls.filter((call) => call.url.startsWith(`${BASE}?`))).toHaveLength(2));
    expect(screen.getByText('El mensaje ya no está disponible.')).toBeInTheDocument();
  });

  it('shows markup in a message as plain text', async () => {
    const markup = '<img src=x onerror="alert(1)"><b>hola</b>';
    serve(pageOf([luis]));
    const base = reply;
    reply = (call) => (call.url === `${BASE}/luis` ? { body: detail(luis, markup) } : base(call));
    renderInbox();
    await openRow('Luis');

    expect(await screen.findByText(markup)).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
  });

  it('lets unreadable messages be opened and managed', async () => {
    serve(pageOf([{ ...luis, content: null }]));
    renderInbox();
    await openRow('Mensaje no legible');

    expect(await screen.findByRole('button', { name: 'Archivar' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /@/ })).not.toBeInTheDocument();
  });

  it.each([
    [401, 'Inicia sesión para consultar los mensajes.'],
    [404, 'El proyecto no existe o no tienes permiso para ver sus mensajes.'],
  ])('explains a %i and hides the inbox', async (status, text) => {
    reply = () => ({ status, body: { message: 'x' } });
    renderInbox();

    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });

  it('retries after a failure', async () => {
    reply = () => ({ status: 503, body: { message: 'No disponible.' } });
    renderInbox();
    const retry = await screen.findByRole('button', { name: 'Reintentar' });
    serve(pageOf([ana]));
    fireEvent.click(retry);

    expect(await row('Ana')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
