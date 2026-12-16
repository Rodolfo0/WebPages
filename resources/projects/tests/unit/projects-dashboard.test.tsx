// @vitest-environment jsdom

import React from 'react';
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ProjectsDashboard from '../../ui/projects-dashboard';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const project = {
  id: 'p1', name: 'Ayuda', slug: 'help', status: 'draft', hasDraft: true, hasPublished: false,
  canEdit: true, canDelete: false, updatedAt: '2026-12-01T00:00:00.000Z',
};

describe('ProjectsDashboard slugs', () => {
  const fetchMock = vi.fn();
  const sent = (method: string) => fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === method)
    .map(([, init]) => JSON.parse((init as RequestInit).body as string) as unknown);

  beforeEach(() => {
    window.matchMedia = vi.fn().mockImplementation(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ projects: [project] }) });
    vi.stubGlobal('fetch', fetchMock);
    render(<MantineProvider><ProjectsDashboard /></MantineProvider>);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  async function openEdit() {
    fireEvent.click(await screen.findByRole('button', { name: 'Acciones para Ayuda' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Editar nombre y dirección', hidden: true }));
    return screen.findByRole('textbox', { name: /Nombre del proyecto/, hidden: true });
  }

  const slugInput = () => screen.getByRole('textbox', { name: /Slug/, hidden: true });
  const submit = (name: string) => fireEvent.submit(screen.getByRole('button', { name, hidden: true }).closest('form')!);

  it('renames a project without sending a slug that was not edited', async () => {
    fireEvent.change(await openEdit(), { target: { value: 'Centro de ayuda' } });
    submit('Guardar cambios');
    await waitFor(() => expect(sent('PATCH')).toEqual([{ name: 'Centro de ayuda' }]));
  });

  it('sends the slug when it changes', async () => {
    await openEdit();
    fireEvent.change(slugInput(), { target: { value: 'ayuda-ana' } });
    submit('Guardar cambios');
    await waitFor(() => expect(sent('PATCH')).toEqual([{ name: 'Ayuda', slug: 'ayuda-ana' }]));
  });

  it('sends a slug that was typed again, because the copy on screen may be stale', async () => {
    await openEdit();
    fireEvent.change(slugInput(), { target: { value: 'hel' } });
    fireEvent.change(slugInput(), { target: { value: 'help' } });
    submit('Guardar cambios');
    await waitFor(() => expect(sent('PATCH')).toEqual([{ name: 'Ayuda', slug: 'help' }]));
  });

  it('forgets that the slug was edited when the dialog is opened again', async () => {
    await openEdit();
    fireEvent.change(slugInput(), { target: { value: 'otra' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar', hidden: true }));
    fireEvent.change(await openEdit(), { target: { value: 'Nuevo nombre' } });
    submit('Guardar cambios');
    await waitFor(() => expect(sent('PATCH')).toEqual([{ name: 'Nuevo nombre' }]));
  });

  it('sends a cleared slug so the server can reject it', async () => {
    await openEdit();
    fireEvent.change(slugInput(), { target: { value: '' } });
    submit('Guardar cambios');
    await waitFor(() => expect(sent('PATCH')).toEqual([{ name: 'Ayuda', slug: '' }]));
  });

  it('suggests a slug that fits for a long name', async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Crear proyecto' }));
    fireEvent.change(await screen.findByRole('textbox', { name: /Nombre del proyecto/, hidden: true }), {
      target: { value: 'Portafolio profesional de arquitectura y diseño interior de Ana Torres' },
    });
    expect(slugInput()).toHaveValue('portafolio-profesional-de-arquitectura-y-diseno-interior-de-ana');
  });
});

describe('ProjectsDashboard publication actions', () => {
  const fetchMock = vi.fn();
  const requestsTo = (method: string) => fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === method)
    .map(([url, init]) => ({ url, body: (init as RequestInit).body }));

  function renderWith(overrides: Record<string, unknown>) {
    const listed = { ...project, draftRevision: 4, canPublish: true, ...overrides };
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ projects: [listed] }) });
    vi.stubGlobal('fetch', fetchMock);
    render(<MantineProvider><ProjectsDashboard /></MantineProvider>);
  }

  async function chooseAction(name: string) {
    fireEvent.click(await screen.findByRole('button', { name: 'Acciones para Ayuda' }));
    fireEvent.click(await screen.findByRole('menuitem', { name, hidden: true }));
  }

  beforeEach(() => {
    window.matchMedia = vi.fn().mockImplementation(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('publishes the saved draft revision after confirming', async () => {
    renderWith({});
    await chooseAction('Publicar sitio');
    fireEvent.click(await screen.findByRole('button', { name: 'Publicar', hidden: true }));

    await waitFor(() => expect(requestsTo('POST')).toEqual([
      { url: '/api/projects/p1/publish', body: JSON.stringify({ draftRevision: 4 }) },
    ]));
    expect(await screen.findByText('Se publicó el sitio de Ayuda.')).toBeInTheDocument();
  });

  it('unpublishes a published site after confirming', async () => {
    renderWith({ status: 'published', hasPublished: true });
    await chooseAction('Despublicar sitio');
    fireEvent.click(await screen.findByRole('button', { name: 'Despublicar', hidden: true }));

    await waitFor(() => expect(requestsTo('DELETE')).toEqual([{ url: '/api/projects/p1/publish', body: undefined }]));
    expect(await screen.findByText('El sitio de Ayuda ya no está publicado.')).toBeInTheDocument();
  });

  it('hides publication actions without the publish permission', async () => {
    renderWith({ status: 'published', hasPublished: true, canPublish: false });
    fireEvent.click(await screen.findByRole('button', { name: 'Acciones para Ayuda' }));
    await screen.findByRole('menuitem', { name: 'Editar nombre y dirección', hidden: true });
    expect(screen.queryByRole('menuitem', { name: 'Despublicar sitio', hidden: true })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Publicar de nuevo', hidden: true })).not.toBeInTheDocument();
  });
});
