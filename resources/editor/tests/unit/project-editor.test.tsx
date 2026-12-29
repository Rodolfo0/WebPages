// @vitest-environment jsdom

import React from 'react';
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPortfolioTemplate } from '../../../projects/domain/portfolio-template';
import ProjectEditor from '../../ui/project-editor';

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

function renderEditor() {
  return render(
    <MantineProvider>
      <ProjectEditor projectId="project-1" />
    </MantineProvider>,
  );
}

describe('ProjectEditor properties panel', () => {
  const fetchMock = vi.fn<typeof fetch>();
  const draftDocument = createPortfolioTemplate('Alex Rivera', 'alex-rivera');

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
    Element.prototype.scrollIntoView = vi.fn();
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
    vi.stubGlobal('ResizeObserver', class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (input, init) => {
      if (init?.method === 'PATCH') return jsonResponse({ message: 'No se pudo guardar.' }, 503);
      if (String(input).endsWith('/assets')) {
        return jsonResponse({ assets: [{ id: 'asset-preview', filename: 'preview-image.png', createdAt: '2026-11-10T00:00:00.000Z' }] });
      }
      return jsonResponse({
        project: {
          id: 'project-1',
          name: 'Alex Rivera',
          slug: 'alex-rivera',
          status: 'draft',
          updatedAt: '2026-10-27T00:00:00.000Z',
          draftRevision: 0,
          canEdit: true,
        },
        draftDocument,
      });
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows uploaded images in a selectable gallery modal', async () => {
    renderEditor();

    fireEvent.click(await screen.findByRole('button', { name: /Elegir imagen|Cambiar imagen/ }));

    await waitFor(() => {
      expect(document.body.querySelector('img[src="/api/assets/asset-preview"]')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Seleccionar preview-image.png' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Elegir imagen del proyecto' })).not.toBeInTheDocument());
    expect(screen.getAllByText('preview-image.png')[0]).toBeInTheDocument();
  });

  it('publishes the saved draft and offers a link to the public snapshot', async () => {
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input).endsWith('/publish') && init?.method === 'POST') {
        return jsonResponse({ project: { status: 'published', siteVersionId: 'version-1' } }, 201);
      }
      if (String(input).endsWith('/assets')) {
        return jsonResponse({ assets: [] });
      }
      return jsonResponse({
        project: {
          id: 'project-1',
          name: 'Alex Rivera',
          slug: 'alex-rivera',
          status: 'draft',
          updatedAt: '2026-10-27T00:00:00.000Z',
          draftRevision: 4,
          canEdit: true,
          canPublish: true,
        },
        draftDocument,
      });
    });
    renderEditor();

    fireEvent.click(await screen.findByRole('button', { name: 'Publicar sitio' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/projects/project-1/publish', expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ draftRevision: 4 }),
      }));
    });
    expect(await screen.findByRole('link', { name: 'Ver sitio publicado' })).toHaveAttribute('href', '/s/alex-rivera');
    expect(screen.getByRole('button', { name: 'Publicar de nuevo' })).toBeInTheDocument();
  });

  it('edits text and keeps the temporary value visible after save failure', async () => {
    renderEditor();

    const headline = await screen.findByLabelText('Titular');
    fireEvent.change(headline, { target: { value: 'Temporary headline' } });

    expect(headline).toHaveValue('Temporary headline');
    expect(await screen.findByRole('alert')).toHaveTextContent('El borrador temporal se conservó');
    expect(screen.getByLabelText('Titular')).toHaveValue('Temporary headline');
    expect(screen.getByRole('button', { name: 'Reintentar guardado' })).toBeEnabled();
  });

  it('does not scroll the preview while text is being edited', async () => {
    renderEditor();

    const headline = await screen.findByLabelText('Titular');
    vi.mocked(Element.prototype.scrollIntoView).mockClear();

    fireEvent.change(headline, { target: { value: 'Live responsive headline' } });

    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it('moves a focused section with ArrowUp and ArrowDown in the section list', async () => {
    renderEditor();

    const sections = await screen.findByRole('navigation', { name: 'Secciones del sitio' });
    const sectionButtons = () => within(sections).getAllByRole('button', { name: /Seleccionar sección/ });
    const initialTitles = sectionButtons().map((button) => button.textContent?.replace(/^\d+\.\s*/, ''));
    const secondSection = sectionButtons()[1];

    fireEvent.keyDown(secondSection, { key: 'ArrowUp' });
    await waitFor(() => {
      expect(sectionButtons()[0]).toHaveTextContent(initialTitles[1] ?? '');
      expect(sectionButtons()[1]).toHaveTextContent(initialTitles[0] ?? '');
    });

    fireEvent.keyDown(sectionButtons()[0], { key: 'ArrowDown' });
    await waitFor(() => {
      expect(sectionButtons()[0]).toHaveTextContent(initialTitles[0] ?? '');
      expect(sectionButtons()[1]).toHaveTextContent(initialTitles[1] ?? '');
    });
  });

  it('moves a focused preview block with ArrowUp and ArrowDown without scrolling the page', async () => {
    renderEditor();

    const canvas = await screen.findByRole('region', { name: 'Canvas del sitio' }).catch(() => screen.getByLabelText('Canvas del sitio'));
    const previewBlocks = () => within(canvas).getAllByRole('button', { name: /Seleccionar sección/ });
    const initialTitles = previewBlocks().map((button) => button.getAttribute('aria-label')?.split(': ').slice(1).join(': '));
    const secondBlock = previewBlocks()[1];
    const scrollIntoView = vi.mocked(Element.prototype.scrollIntoView);
    scrollIntoView.mockClear();

    fireEvent.keyDown(secondBlock, { key: 'ArrowUp' });
    await waitFor(() => {
      expect(previewBlocks()[0]).toHaveAttribute('aria-label', expect.stringContaining(initialTitles[1] ?? ''));
      expect(previewBlocks()[1]).toHaveAttribute('aria-label', expect.stringContaining(initialTitles[0] ?? ''));
    });
    expect(scrollIntoView).not.toHaveBeenCalled();

    fireEvent.keyDown(previewBlocks()[0], { key: 'ArrowDown' });
    await waitFor(() => {
      expect(previewBlocks()[0]).toHaveAttribute('aria-label', expect.stringContaining(initialTitles[0] ?? ''));
      expect(previewBlocks()[1]).toHaveAttribute('aria-label', expect.stringContaining(initialTitles[1] ?? ''));
    });
  });

  it('opens the delete confirmation when Delete is pressed on a section row', async () => {
    renderEditor();

    const sections = await screen.findByRole('navigation', { name: 'Secciones del sitio' });
    const sectionButtons = within(sections).getAllByRole('button', { name: /Seleccionar sección/ });
    fireEvent.keyDown(sectionButtons[0], { key: 'Delete' });

    expect(await screen.findByRole('dialog')).toHaveTextContent('¿Seguro que quieres eliminar Presentación?');
    expect(within(sections).getAllByRole('button', { name: /Seleccionar sección/ })).toHaveLength(8);

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar sección' }));
    await waitFor(() => {
      expect(within(sections).getAllByRole('button', { name: /Seleccionar sección/ })).toHaveLength(7);
    });
  });

  it('opens the delete confirmation when Delete is pressed on a focused preview block', async () => {
    renderEditor();

    const canvas = await screen.findByRole('region', { name: 'Canvas del sitio' });
    const previewBlock = within(canvas).getAllByRole('button', { name: /Seleccionar sección/ })[1];
    fireEvent.keyDown(previewBlock, { key: 'Del' });

    expect(await screen.findByRole('dialog')).toHaveTextContent('¿Seguro que quieres eliminar Sobre mí?');
  });

  it('opens the delete confirmation when Backspace is pressed on a section row', async () => {
    renderEditor();

    const sections = await screen.findByRole('navigation', { name: 'Secciones del sitio' });
    fireEvent.keyDown(within(sections).getAllByRole('button', { name: /Seleccionar sección/ })[0], { key: 'Backspace' });

    expect(await screen.findByRole('dialog')).toHaveTextContent('¿Seguro que quieres eliminar Presentación?');
  });

  it('duplicates the focused section with Shift+D', async () => {
    renderEditor();

    const sections = await screen.findByRole('navigation', { name: 'Secciones del sitio' });
    const sectionButtons = () => within(sections).getAllByRole('button', { name: /Seleccionar sección/ });
    const originalTitle = sectionButtons()[1].textContent?.replace(/^\d+\.\s*/, '');

    fireEvent.keyDown(sectionButtons()[1], { key: 'D', shiftKey: true });
    await waitFor(() => {
      expect(sectionButtons()).toHaveLength(9);
      expect(sectionButtons()[2]).toHaveTextContent(originalTitle ?? '');
    });
  });

  it('duplicates a focused preview block with Shift+D', async () => {
    renderEditor();

    const canvas = await screen.findByRole('region', { name: 'Canvas del sitio' });
    const previewBlocks = () => within(canvas).getAllByRole('button', { name: /Seleccionar sección/ });
    const originalTitle = previewBlocks()[1].getAttribute('aria-label')?.split(': ').slice(1).join(': ');

    fireEvent.keyDown(previewBlocks()[1], { key: 'D', shiftKey: true });
    await waitFor(() => {
      expect(previewBlocks()).toHaveLength(9);
      expect(previewBlocks()[2]).toHaveAttribute('aria-label', expect.stringContaining(originalTitle ?? ''));
    });
  });

  it('reorders sections from the keyboard', async () => {
    renderEditor();

    const sections = await screen.findByRole('navigation', { name: 'Secciones del sitio' });
    const sectionButtons = () => within(sections).getAllByRole('button').filter((button) => button.getAttribute('aria-label')?.startsWith('Seleccionar secci'));
    const firstTitle = sectionButtons()[0].textContent?.replace(/^\d+\.\s*/, '');
    const movedTitle = sectionButtons()[2].textContent?.replace(/^\d+\.\s*/, '');

    fireEvent.keyDown(sectionButtons()[2], { key: 'ArrowUp' });

    await waitFor(() => {
      expect(sectionButtons()[0]).toHaveTextContent(firstTitle ?? '');
      expect(sectionButtons()[1]).toHaveTextContent(movedTitle ?? '');
    });
  });

  it('reorders preview blocks when dropped onto the visible placeholder', async () => {
    renderEditor();

    const canvas = await screen.findByRole('region', { name: 'Canvas del sitio' });
    const previewBlocks = () => within(canvas).getAllByRole('button', { name: /Seleccionar sección/ });
    const firstTitle = previewBlocks()[0].getAttribute('aria-label')?.split(': ').slice(1).join(': ');
    const draggedTitle = previewBlocks()[2].getAttribute('aria-label')?.split(': ').slice(1).join(': ');

    fireEvent.dragStart(previewBlocks()[2], { dataTransfer: { effectAllowed: 'none', setData: vi.fn() } });
    fireEvent.dragOver(previewBlocks()[0], { dataTransfer: { dropEffect: 'none' } });
    const placeholder = canvas.querySelector('[class*="dropPlaceholder"][data-position="after"]');
    expect(placeholder).toBeInTheDocument();
    fireEvent.drop(placeholder!, { dataTransfer: { dropEffect: 'none' } });

    await waitFor(() => {
      expect(previewBlocks()[0]).toHaveAttribute('aria-label', expect.stringContaining(firstTitle ?? ''));
      expect(previewBlocks()[1]).toHaveAttribute('aria-label', expect.stringContaining(draggedTitle ?? ''));
    });
  });

  it('clears a save failure when the text returns to the last saved value', async () => {
    renderEditor();

    const headline = await screen.findByLabelText('Titular');
    fireEvent.change(headline, { target: { value: 'Temporary headline' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('El borrador temporal se conservó');

    fireEvent.change(headline, { target: { value: 'Hola, soy Alex Rivera' } });

    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByText('Guardado')).toBeInTheDocument();
    });
    expect(screen.getByLabelText('Titular')).toHaveValue('Hola, soy Alex Rivera');
  });

  it('limits the hero headline to 120 characters and rejects longer input by the schema', async () => {
    renderEditor();

    const headline = await screen.findByLabelText('Titular');
    expect(headline).toHaveAttribute('maxlength', '120');

    const validHeadline = 'Hola, soy Alex Rivera' + ' a'.repeat(60);
    fireEvent.change(headline, { target: { value: validHeadline.slice(0, 120) } });
    expect(headline).toHaveValue(validHeadline.slice(0, 120));
    expect(screen.getByText('120/120 caracteres')).toBeInTheDocument();

    const invalidHeadline = validHeadline.slice(0, 120) + 'x';
    fireEvent.change(headline, { target: { value: invalidHeadline } });
    expect(await screen.findByText(/no puede superar 120 caracteres/i)).toBeInTheDocument();

    fireEvent.change(headline, { target: { value: 'Hola, soy Alex Rivera' } });
    expect(screen.queryByText(/no puede superar 120 caracteres/i)).not.toBeInTheDocument();
    expect(screen.getByText('21/120 caracteres')).toBeInTheDocument();
  });

  it('shows a clear field error for an unsafe link without replacing the draft', async () => {
    renderEditor();

    const link = await screen.findByLabelText('Enlace del botón');
    fireEvent.change(link, { target: { value: 'javascript:alert(1)' } });

    expect(link).toHaveValue('javascript:alert(1)');
    expect(await screen.findByText(/debe comenzar con http:\/\/|debe comenzar con https:\/\/|begin with http/i)).toBeInTheDocument();
  });

  it('does not show the image identifier and provides upload and clear actions', async () => {
    renderEditor();

    await screen.findByRole('button', { name: /Elegir imagen|Cambiar imagen/ });
    expect(screen.queryByLabelText('Imagen')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Subir imagen' })[0]).toBeEnabled();
    expect(screen.getAllByRole('button', { name: 'Quitar imagen' })[0]).toBeInTheDocument();
  });

  it('edits image fields, alignment, visibility and spacing', async () => {
    renderEditor();

    await screen.findByRole('button', { name: /Elegir imagen|Cambiar imagen/ });
    fireEvent.click(screen.getAllByRole('button', { name: 'Quitar imagen' })[0]);
    fireEvent.change(screen.getAllByLabelText('Texto alternativo')[0], { target: { value: 'Portrait of Alex' } });
    fireEvent.click(screen.getAllByRole('combobox', { name: 'Alineación' })[0]);
    fireEvent.click(await screen.findByText('Derecha'));
    fireEvent.click(screen.getByRole('switch', { name: 'Ocultar sección' }));

    expect(screen.getAllByText('Sin imagen seleccionada')[0]).toBeInTheDocument();
    expect(screen.getAllByLabelText('Texto alternativo')[0]).toHaveValue('Portrait of Alex');
    expect(screen.getAllByRole('combobox', { name: 'Alineación' })[0]).toHaveValue('Derecha');
    expect(screen.getAllByRole('combobox', { name: 'Espaciado' })[0]).toHaveValue('Amplio');
    expect(screen.getByRole('switch', { name: 'Ocultar sección' })).toBeChecked();
  });

  it('undoes a run of keystrokes in one field as a single change', async () => {
    renderEditor();

    const headline = await screen.findByLabelText('Titular');
    const original = (headline as HTMLInputElement).value;
    for (const value of ['A', 'An', 'Ana']) fireEvent.change(headline, { target: { value } });
    fireEvent.change(screen.getByLabelText('Texto superior'), { target: { value: 'Taller' } });

    fireEvent.click(screen.getByRole('button', { name: 'Deshacer' }));
    expect(screen.getByLabelText('Texto superior')).toHaveValue('Portafolio');
    expect(screen.getByLabelText('Titular')).toHaveValue('Ana');

    fireEvent.click(screen.getByRole('button', { name: 'Deshacer' }));
    expect(screen.getByLabelText('Titular')).toHaveValue(original);
    expect(screen.getByRole('button', { name: 'Deshacer' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Rehacer' }));
    expect(screen.getByLabelText('Titular')).toHaveValue('Ana');
  });

  it('starts a new change after a pause in the same field', async () => {
    renderEditor();

    const headline = await screen.findByLabelText('Titular');
    const now = vi.spyOn(Date, 'now');
    try {
      now.mockReturnValue(10_000);
      fireEvent.change(headline, { target: { value: 'Ana' } });
      now.mockReturnValue(12_000);
      fireEvent.change(headline, { target: { value: 'Ana López' } });
    } finally {
      now.mockRestore();
    }

    fireEvent.click(screen.getByRole('button', { name: 'Deshacer' }));
    expect(screen.getByLabelText('Titular')).toHaveValue('Ana');
  });

  it('leaves nothing to undo when the text returns to its starting value', async () => {
    renderEditor();

    const headline = await screen.findByLabelText('Titular');
    const original = (headline as HTMLInputElement).value;
    fireEvent.change(headline, { target: { value: `${original}!` } });
    fireEvent.change(headline, { target: { value: original } });

    expect(screen.getByRole('button', { name: 'Deshacer' })).toBeDisabled();
  });

  it('labels every property of experience and testimonials in Spanish', async () => {
    renderEditor();

    fireEvent.click(await screen.findByRole('button', { name: /Seleccionar sección 3: Experiencia, página/ }));
    expect(screen.getAllByLabelText('Empresa')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: /Seleccionar sección 6: Testimonios, página/ }));
    expect(screen.getAllByLabelText('Autor')).toHaveLength(2);
  });

  it('toggles visual setups between default, modern and artsy', async () => {
    renderEditor();

    const setupCombobox = await screen.findByRole('combobox', { name: 'Estilo' });
    expect(setupCombobox).toHaveValue('Clásico');

    fireEvent.click(setupCombobox);
    fireEvent.click(await screen.findByText('Moderno'));
    expect(screen.getByRole('combobox', { name: 'Estilo' })).toHaveValue('Moderno');

    fireEvent.click(screen.getByRole('combobox', { name: 'Estilo' }));
    fireEvent.click(await screen.findByText('Artístico'));
    expect(screen.getByRole('combobox', { name: 'Estilo' })).toHaveValue('Artístico');
  });

  it('disables editing when the project is read-only', async () => {
    fetchMock.mockImplementation(async (_input, init) => {
      if (init?.method === 'PATCH') return jsonResponse({ message: 'No se pudo guardar.' }, 503);
      return jsonResponse({
        project: {
          id: 'project-1',
          name: 'Alex Rivera',
          slug: 'alex-rivera',
          status: 'draft',
          updatedAt: '2026-10-27T00:00:00.000Z',
          draftRevision: 0,
          canEdit: false,
        },
        draftDocument,
      });
    });

    renderEditor();
    expect(await screen.findByLabelText('Titular')).toBeDisabled();
  });
});

describe('ProjectEditor autosave', () => {
  const fetchMock = vi.fn<typeof fetch>();
  const draftDocument = createPortfolioTemplate('Alex Rivera', 'alex-rivera');

  function projectResponse(revision: number, document = draftDocument) {
    return jsonResponse({
      project: {
        id: 'project-1',
        name: 'Alex Rivera',
        slug: 'alex-rivera',
        status: 'draft',
        updatedAt: '2026-10-27T00:00:00.000Z',
        draftRevision: revision,
        canEdit: true,
      },
      draftDocument: document,
    });
  }

  function patchBodies() {
    return fetchMock.mock.calls
      .filter(([, init]) => init?.method === 'PATCH')
      .map(([, init]) => JSON.parse(String(init?.body)) as {
        draftDocument: typeof draftDocument;
        draftRevision: number;
      });
  }

  function headlineOf(document: typeof draftDocument) {
    return document.pages[0].blocks[0].props.headline;
  }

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
    Element.prototype.scrollIntoView = vi.fn();
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
    vi.stubGlobal('ResizeObserver', class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('saves after a short pause with the base revision and shows the save states', async () => {
    let revision = 7;
    fetchMock.mockImplementation(async (_input, init) => {
      if (init?.method === 'PATCH') {
        revision += 1;
        return jsonResponse({ project: { draftRevision: revision } });
      }
      return projectResponse(revision);
    });
    renderEditor();

    const headline = await screen.findByLabelText('Titular');
    fireEvent.change(headline, { target: { value: 'First headline' } });
    expect(screen.getByText(/Guardando/)).toHaveTextContent('Guardando…');
    expect(patchBodies()).toHaveLength(0);

    await waitFor(() => expect(screen.getByText('Guardado')).toBeInTheDocument());
    expect(patchBodies()).toEqual([expect.objectContaining({ draftRevision: 7 })]);

    fireEvent.change(headline, { target: { value: 'Second headline' } });
    await waitFor(() => expect(patchBodies()).toHaveLength(2));
    expect(patchBodies()[1].draftRevision).toBe(8);
    expect(headlineOf(patchBodies()[1].draftDocument)).toBe('Second headline');
  });

  it('waits for the pending save before sending newer edits', async () => {
    let releaseFirstSave: (response: Response) => void = () => {};
    let patchCount = 0;
    fetchMock.mockImplementation(async (_input, init) => {
      if (init?.method !== 'PATCH') return projectResponse(1);
      patchCount += 1;
      if (patchCount === 1) {
        return new Promise<Response>((resolve) => { releaseFirstSave = resolve; });
      }
      return jsonResponse({ project: { draftRevision: 3 } });
    });
    renderEditor();

    const headline = await screen.findByLabelText('Titular');
    fireEvent.change(headline, { target: { value: 'First headline' } });
    await waitFor(() => expect(patchBodies()).toHaveLength(1));

    fireEvent.change(headline, { target: { value: 'Newer headline' } });
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(patchBodies()).toHaveLength(1);

    releaseFirstSave(jsonResponse({ project: { draftRevision: 2 } }));
    await waitFor(() => expect(patchBodies()).toHaveLength(2));
    expect(patchBodies()[1]).toMatchObject({ draftRevision: 2 });
    expect(headlineOf(patchBodies()[1].draftDocument)).toBe('Newer headline');
    await waitFor(() => expect(screen.getByText('Guardado')).toBeInTheDocument());
  });

  it('keeps local changes on a conflict and stops saving over the newer version', async () => {
    const newerDocument = structuredClone(draftDocument);
    newerDocument.pages[0].blocks[0].props.headline = 'Saved from another tab';
    let loads = 0;
    fetchMock.mockImplementation(async (_input, init) => {
      if (init?.method === 'PATCH') {
        return jsonResponse({ error: 'project_draft_conflict', message: 'Hay una versión más reciente.' }, 409);
      }
      loads += 1;
      return loads === 1 ? projectResponse(1) : projectResponse(4, newerDocument);
    });
    renderEditor();

    const headline = await screen.findByLabelText('Titular');
    fireEvent.change(headline, { target: { value: 'Stale headline' } });

    expect(await screen.findByRole('alert')).toHaveTextContent('Hay una versión más reciente del borrador');
    expect(screen.getByText('Error al guardar')).toBeInTheDocument();
    expect(screen.getByLabelText('Titular')).toHaveValue('Stale headline');
    expect(screen.queryByRole('button', { name: 'Reintentar guardado' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Titular'), { target: { value: 'Still stale' } });
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(patchBodies()).toHaveLength(1);
    expect(screen.getByLabelText('Titular')).toHaveValue('Still stale');

    fireEvent.click(screen.getByRole('button', { name: 'Cargar versión más reciente' }));
    await waitFor(() => expect(screen.getByLabelText('Titular')).toHaveValue('Saved from another tab'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Guardado')).toBeInTheDocument();
  });
});
