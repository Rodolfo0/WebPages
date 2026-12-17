import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { collectSiteDocumentAssetIds, createSiteDocumentSchema, DEFAULT_THEME_TOKENS } from '../..';

// A minimal registry, so the contract is tested without depending on the product blocks.
const registry = {
  text: {
    propsSchema: z.strictObject({ body: z.string().max(20), imageAssetId: z.string().default('') }),
    defaultProps: { body: 'Hola', imageAssetId: '' },
    assetIdsFromProps: (props: Record<string, unknown>) => (props.imageAssetId ? [String(props.imageAssetId)] : []),
  },
};
const schema = createSiteDocumentSchema(registry);

function validDocument() {
  return {
    version: 1,
    site: { title: 'Mi sitio', slug: 'mi-sitio', theme: DEFAULT_THEME_TOKENS },
    pages: [{ id: 'page-1', path: '/', blocks: [{ id: 'block-1', type: 'text', props: { body: 'Hola' } }] }],
  };
}

function rejects(document: unknown) {
  return !schema.safeParse(document).success;
}

describe('SiteDocument validation', () => {
  it('accepts a valid document and fills block and theme defaults', () => {
    const parsed = schema.parse({ ...validDocument(), site: { title: 'Mi sitio', slug: 'mi-sitio' } });
    expect(parsed.site.theme).toEqual(DEFAULT_THEME_TOKENS);
    expect(parsed.pages[0].blocks[0].props).toEqual({ body: 'Hola', imageAssetId: '' });
  });

  it.each([
    ['a missing body', null],
    ['an array', []],
    ['an unsupported version', { ...validDocument(), version: 2 }],
    ['no pages', { ...validDocument(), pages: [] }],
    ['an empty title', { ...validDocument(), site: { ...validDocument().site, title: '   ' } }],
    ['a title over 120 characters', { ...validDocument(), site: { ...validDocument().site, title: 'x'.repeat(121) } }],
    ['a description over 160 characters', { ...validDocument(), site: { ...validDocument().site, description: 'x'.repeat(161) } }],
    ['an invalid slug', { ...validDocument(), site: { ...validDocument().site, slug: '../admin' } }],
  ])('rejects %s', (_case, document) => {
    expect(rejects(document)).toBe(true);
  });

  it.each([
    ['the document', (document: ReturnType<typeof validDocument>) => ({ ...document, owner: 'x' })],
    ['the site', (document: ReturnType<typeof validDocument>) => ({ ...document, site: { ...document.site, script: 'x' } })],
    ['the theme', (document: ReturnType<typeof validDocument>) => ({ ...document, site: { ...document.site, theme: { ...document.site.theme, css: 'x' } } })],
    ['a page', (document: ReturnType<typeof validDocument>) => ({ ...document, pages: [{ ...document.pages[0], html: 'x' }] })],
    ['a block', (document: ReturnType<typeof validDocument>) => ({ ...document, pages: [{ ...document.pages[0], blocks: [{ ...document.pages[0].blocks[0], onClick: 'x' }] }] })],
    ['block props', (document: ReturnType<typeof validDocument>) => ({ ...document, pages: [{ ...document.pages[0], blocks: [{ ...document.pages[0].blocks[0], props: { body: 'Hola', html: '<b>x</b>' } }] }] })],
  ])('rejects unknown properties in %s', (_case, change) => {
    expect(rejects(change(validDocument()))).toBe(true);
  });

  it('rejects unregistered block types and invalid block props', () => {
    const document = validDocument();
    expect(rejects({ ...document, pages: [{ ...document.pages[0], blocks: [{ id: 'b', type: 'script', props: {} }] }] })).toBe(true);
    expect(rejects({ ...document, pages: [{ ...document.pages[0], blocks: [{ id: 'b', type: 'Text', props: {} }] }] })).toBe(true);
    expect(rejects({ ...document, pages: [{ ...document.pages[0], blocks: [{ id: 'b', type: 'text', props: { body: 'x'.repeat(21) } }] }] })).toBe(true);
  });

  it('rejects props that are not plain JSON', () => {
    const document = validDocument();
    for (const props of [new Date(), new Map(), ['body'], 'body']) {
      expect(rejects({ ...document, pages: [{ ...document.pages[0], blocks: [{ id: 'b', type: 'text', props }] }] })).toBe(true);
    }
  });

  it.each(['#12', 'red', 'url(x)', '#1234567', 'expression(alert(1))'])('rejects the theme color %s', (color) => {
    const document = validDocument();
    const theme = { ...document.site.theme, colors: { ...document.site.theme.colors, accent: color } };
    expect(rejects({ ...document, site: { ...document.site, theme } })).toBe(true);
  });

  it.each(['', 'about', '/About', '/../admin', '/a b', '/a//b', `/${'a'.repeat(200)}`])('rejects the page path %j', (path) => {
    const document = validDocument();
    expect(rejects({ ...document, pages: [{ ...document.pages[0], path }] })).toBe(true);
  });

  it('rejects duplicate page ids, page paths and block ids', () => {
    const document = validDocument();
    const page = document.pages[0];
    expect(rejects({ ...document, pages: [page, { ...page, path: '/otra' }] })).toBe(true);
    expect(rejects({ ...document, pages: [page, { ...page, id: 'page-2' }] })).toBe(true);
    expect(rejects({ ...document, pages: [{ ...page, blocks: [page.blocks[0], page.blocks[0]] }] })).toBe(true);
  });

  it('only collects asset ids from a valid document', () => {
    const document = validDocument();
    const withImage = { ...document, pages: [{ ...document.pages[0], blocks: [{ id: 'b', type: 'text', props: { body: 'x', imageAssetId: 'asset-1' } }] }] };
    expect(collectSiteDocumentAssetIds(registry, withImage)).toEqual(['asset-1']);
    expect(() => collectSiteDocumentAssetIds(registry, { ...withImage, extra: true })).toThrow();
  });

  it('refuses block schemas that accept unknown properties', () => {
    const loose = { propsSchema: z.object({ body: z.string() }), defaultProps: { body: '' } };
    expect(() => createSiteDocumentSchema({ loose })).toThrow(/rechazar propiedades desconocidas/);
  });
});
