import { describe, expect, it } from 'vitest';
import { canonicalSitePath, publishedSiteTitle } from '../..';

describe('canonicalSitePath', () => {
  it('corrects only the case', () => {
    expect(canonicalSitePath('Mi-Sitio')).toBe('/s/mi-sitio');
    expect(canonicalSitePath('API')).toBe('/s/api');
  });

  it('keeps the query string', () => {
    expect(canonicalSitePath('Mi-Sitio', { utm_source: 'mail', ref: 'a b&c=ñ' })).toBe('/s/mi-sitio?utm_source=mail&ref=a+b%26c%3D%C3%B1');
    expect(canonicalSitePath('Ana', { tag: ['x', 'y'], empty: '', none: undefined })).toBe('/s/ana?tag=x&tag=y&empty=');
    expect(canonicalSitePath('Ana', {})).toBe('/s/ana');
    expect(canonicalSitePath('ana', { a: '1' })).toBeNull();
  });

  it.each(['mi-sitio', '', 'Mi Sitio', 'Mi_Sitio', '-Ana', 'ÁNA', '//EVIL.example', '..%2FAPI', '../API', 'A\\B', 'A'.repeat(64)])(
    'does not redirect %j',
    (slug) => expect(canonicalSitePath(slug)).toBeNull(),
  );
});

describe('publishedSiteTitle', () => {
  it('reads the title of the snapshot', () => {
    expect(publishedSiteTitle({ document: { site: { title: 'Ana Torres' } } })).toBe('Ana Torres');
  });

  it.each([{}, { site: null }, { site: 'x' }, { site: {} }, { site: { title: '  ' } }, { site: { title: 5 } }])(
    'falls back for %j',
    (document) => expect(publishedSiteTitle({ document })).toBe('Sitio publicado'),
  );
});
