// @vitest-environment jsdom

import React from 'react';
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PanelShell from '../panel-shell';

const navigation = vi.hoisted(() => ({ push: vi.fn(), pathname: '/app/messages' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: navigation.push }),
  usePathname: () => navigation.pathname,
}));
vi.mock('next/link', () => ({
  default: (props: React.ComponentProps<'a'>) => <a {...props} />,
}));

describe('PanelShell', () => {
  const fetchMock = vi.fn();

  function renderShell(small = false) {
    window.matchMedia = vi.fn().mockImplementation(() => ({ matches: small, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    render(<MantineProvider><PanelShell><p>Contenido</p></PanelShell></MantineProvider>);
  }

  const toggle = (name: string) => screen.getByRole('button', { name });
  const content = () => screen.getByText('Contenido').parentElement;

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('links both panels and marks the current one', () => {
    renderShell();
    expect(screen.getByRole('link', { name: 'Proyectos' })).toHaveAttribute('href', '/app/projects');
    expect(screen.getByRole('link', { name: 'Proyectos' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('link', { name: 'Mensajes' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText('Contenido')).toBeInTheDocument();
  });

  it('ends the session', async () => {
    renderShell();
    fetchMock.mockResolvedValue({ ok: true });
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));

    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/'));
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', { method: 'POST' });
  });

  it('stays on the panel when the session could not be ended', async () => {
    renderShell();
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ message: 'No se pudo cerrar.' }) });
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cerrar.');
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it('starts collapsed on small screens, keeping the names of the links', () => {
    renderShell(true);

    expect(toggle('Expandir menú')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('link', { name: 'Mensajes' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeInTheDocument();
    expect(content()).not.toHaveAttribute('inert');
  });

  it('expands over an inert content and collapses with Escape, returning focus', () => {
    renderShell(true);
    fireEvent.click(toggle('Expandir menú'));
    expect(toggle('Colapsar menú')).toHaveAttribute('aria-expanded', 'true');
    expect(content()).toHaveAttribute('inert');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(content()).not.toHaveAttribute('inert');
    expect(toggle('Expandir menú')).toHaveFocus();
  });

  it('collapses when a panel is chosen', () => {
    renderShell(true);
    fireEvent.click(toggle('Expandir menú'));
    fireEvent.click(screen.getByRole('link', { name: 'Proyectos' }));

    expect(toggle('Expandir menú')).toBeInTheDocument();
    expect(content()).not.toHaveAttribute('inert');
  });

  it('never blocks the content on large screens', () => {
    renderShell(false);
    fireEvent.click(toggle('Expandir menú'));

    expect(content()).not.toHaveAttribute('inert');
  });
});
