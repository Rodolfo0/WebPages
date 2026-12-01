// @vitest-environment jsdom

import React from 'react';
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MessagesPanel from '../../ui/messages-panel';

const replace = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));
vi.mock('../../ui/messages-inbox', () => ({
  default: ({ projectId, showProjectName }: { projectId: string; showProjectName: boolean }) => (
    <div data-testid="inbox" data-name={String(showProjectName)}>{projectId}</div>
  ),
}));

const project = (id: string, canReadMessages = true) => ({ id, name: `Proyecto ${id}`, slug: id, canReadMessages });

describe('MessagesPanel', () => {
  const fetchMock = vi.fn();
  const serve = (body: unknown, status = 200) => fetchMock.mockResolvedValue({ ok: status < 400, status, json: async () => body });
  const panel = (projectId: string | null) => <MantineProvider><MessagesPanel projectId={projectId} /></MantineProvider>;

  beforeEach(() => {
    window.matchMedia = vi.fn().mockImplementation(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    Element.prototype.scrollIntoView = vi.fn();
    Object.defineProperty(document, 'fonts', { configurable: true, value: { addEventListener: vi.fn(), removeEventListener: vi.fn() } });
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('opens the first project whose messages can be read and offers only those', async () => {
    serve({ projects: [project('a', false), project('b'), project('c')] });
    render(panel(null));

    expect(await screen.findByTestId('inbox')).toHaveTextContent('b');
    fireEvent.click(screen.getByRole('combobox', { name: 'Proyecto' }));
    const options = await screen.findAllByRole('option', { hidden: true });
    expect(options.map((option) => option.textContent)).toEqual(['Proyecto b (/s/b)', 'Proyecto c (/s/c)']);
  });

  it('keeps the selection in the URL', async () => {
    serve({ projects: [project('b'), project('c/1')] });
    const { rerender } = render(panel('b'));
    fireEvent.click(await screen.findByRole('combobox', { name: 'Proyecto' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Proyecto c/1 (/s/c/1)', hidden: true }));

    expect(replace).toHaveBeenCalledWith('/app/messages?project=c%2F1');
    rerender(panel('c/1'));
    expect(screen.getByTestId('inbox')).toHaveTextContent('c/1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('opens a project from its URL even when it cannot be listed', async () => {
    serve({ projects: [] });
    render(panel('hidden'));

    expect(await screen.findByTestId('inbox')).toHaveTextContent('hidden');
    expect(screen.getByTestId('inbox')).toHaveAttribute('data-name', 'true');
  });

  it('explains that there is nothing to read', async () => {
    serve({ projects: [project('a', false)] });
    render(panel(null));

    expect(await screen.findByText('No tienes proyectos con mensajes disponibles.')).toBeInTheDocument();
    expect(screen.queryByTestId('inbox')).not.toBeInTheDocument();
  });

  it('asks to sign in without a session', async () => {
    serve({}, 401);
    render(panel('b'));

    expect(await screen.findByRole('link', { name: 'Iniciar sesión' })).toHaveAttribute('href', '/');
    expect(screen.queryByTestId('inbox')).not.toBeInTheDocument();
  });

  it('retries after a failure', async () => {
    serve({ message: 'No disponible.' }, 503);
    render(panel(null));
    const retry = await screen.findByRole('button', { name: 'Reintentar' });
    serve({ projects: [project('b')] });
    fireEvent.click(retry);

    expect(await screen.findByTestId('inbox')).toHaveTextContent('b');
  });
});
