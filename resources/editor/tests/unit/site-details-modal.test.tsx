// @vitest-environment jsdom

import React from 'react';
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SiteDetailsModal } from '../../ui/site-details-modal';

beforeEach(() => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  // The autosize textarea listens to font loading, which jsdom does not provide.
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { addEventListener: vi.fn(), removeEventListener: vi.fn() },
  });
});

afterEach(cleanup);

type ChangeHandler = (details: { title: string; description: string }) => Record<string, string> | null;

function renderModal(onChange = vi.fn<ChangeHandler>(() => null), canEdit = true) {
  render(
    <MantineProvider>
      <SiteDetailsModal opened onClose={() => {}} details={{ title: 'Alex', description: '' }} canEdit={canEdit} onChange={onChange} />
    </MantineProvider>,
  );
  return onChange;
}

describe('SiteDetailsModal', () => {
  it('sends each change with both fields', () => {
    const onChange = renderModal();
    fireEvent.change(screen.getByRole('textbox', { name: /Descripción/ }), { target: { value: 'Mi trabajo' } });
    expect(onChange).toHaveBeenLastCalledWith({ title: 'Alex', description: 'Mi trabajo' });
  });

  it('shows the errors returned for invalid details', () => {
    renderModal(vi.fn<ChangeHandler>(() => ({ title: 'Escribe un título de hasta 120 caracteres.' })));
    fireEvent.change(screen.getByRole('textbox', { name: /Título/ }), { target: { value: '' } });
    expect(screen.getByText('Escribe un título de hasta 120 caracteres.')).toBeInTheDocument();
  });

  it('is read-only without edit permission', () => {
    renderModal(vi.fn<ChangeHandler>(() => null), false);
    expect(screen.getByRole('textbox', { name: /Título/ })).toBeDisabled();
  });
});
