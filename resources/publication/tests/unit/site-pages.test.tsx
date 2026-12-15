// @vitest-environment jsdom

import React from 'react';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { aboutBlock, contactBlock, heroBlock } from '../../../blocks';
import { DEFAULT_THEME_TOKENS } from '../../../site-document';
import PublishedSiteView, { readPublishedPage } from '../../ui/published-site-view';
import SiteNotFound from '../../ui/site-not-found';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ENDPOINT = '/api/sites/mi-portafolio/messages';

function snapshot(blocks: { id: string; type: string; props: Record<string, unknown> }[], path = '/') {
  return {
    projectId: 'project-1',
    siteVersionId: 'version-1',
    document: {
      version: 1,
      site: { title: 'Mi portafolio', slug: 'mi-portafolio', theme: DEFAULT_THEME_TOKENS },
      pages: [{ id: 'page-1', path, blocks }],
    },
  };
}

function renderSite(blocks: Parameters<typeof snapshot>[0]) {
  const page = readPublishedPage(snapshot(blocks), '/');
  if (!page) throw new Error('expected a readable page');
  return render(<PublishedSiteView page={page} contactFormEndpoint={ENDPOINT} />);
}

describe('public pages', () => {
  it('explains that the site is not available and offers a way out', () => {
    render(<SiteNotFound />);
    expect(screen.getByRole('heading', { level: 1, name: 'Página no disponible' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ir al inicio' })).toHaveAttribute('href', '/');
  });
});

describe('published site', () => {
  it('renders the snapshot blocks in order with the editor renderers', () => {
    renderSite([
      { id: 'hero', type: heroBlock.type, props: { ...heroBlock.defaultProps, headline: 'Hola, soy Ana' } },
      { id: 'about', type: aboutBlock.type, props: { ...aboutBlock.defaultProps, heading: 'Quién soy' } },
    ]);

    const headings = screen.getAllByRole('heading').map((heading) => heading.textContent);
    expect(headings.indexOf('Hola, soy Ana')).toBeGreaterThanOrEqual(0);
    expect(headings.indexOf('Hola, soy Ana')).toBeLessThan(headings.indexOf('Quién soy'));
  });

  it('leaves hidden blocks out of the page', () => {
    const { container } = renderSite([
      { id: 'about', type: aboutBlock.type, props: { ...aboutBlock.defaultProps, heading: 'Borrador oculto', hidden: true } },
    ]);
    expect(container).not.toHaveTextContent('Borrador oculto');
  });

  it('shows stored text as plain text', () => {
    const { container } = renderSite([
      { id: 'about', type: aboutBlock.type, props: { ...aboutBlock.defaultProps, heading: '<img src=x onerror="alert(1)">' } },
    ]);
    expect(screen.getByRole('heading', { name: '<img src=x onerror="alert(1)">' })).toBeInTheDocument();
    expect(container.querySelector('img[src="x"]')).toBeNull();
  });

  it('enables the contact form with the public endpoint', () => {
    renderSite([{ id: 'contact', type: contactBlock.type, props: { ...contactBlock.defaultProps, formEnabled: true } }]);
    expect(screen.getByRole('button', { name: 'Enviar mensaje' })).toBeEnabled();
  });

  it('rejects a snapshot that no longer validates and logs only ids', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const page = readPublishedPage(snapshot([{ id: 'x', type: 'retired-block', props: { secret: 'texto' } }]), '/');

    expect(page).toBeNull();
    expect(log).toHaveBeenCalledWith('published_snapshot_invalid', { projectId: 'project-1', siteVersionId: 'version-1' });
  });

  it('resolves pages by path, ignoring a trailing slash', () => {
    expect(readPublishedPage(snapshot([], '/blog/'), '/blog')).not.toBeNull();
    expect(readPublishedPage(snapshot([], '/blog'), '/')).toBeNull();
  });
});
