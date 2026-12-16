import { describe, expect, it } from 'vitest';
import { canonicalSitePath, managedSiteUrl, publishedSiteDescription, publishedSiteTitle } from '../..';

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

describe('publishedSiteDescription', () => {
  it('reads a trimmed description and ignores missing or blank ones', () => {
    expect(publishedSiteDescription({ document: { site: { description: ' Mi trabajo. ' } } })).toBe('Mi trabajo.');
    expect(publishedSiteDescription({ document: { site: { description: '  ' } } })).toBeNull();
    expect(publishedSiteDescription({ document: { site: {} } })).toBeNull();
    expect(publishedSiteDescription({ document: {} })).toBeNull();
  });
});

describe('managedSiteUrl', () => {
  it('builds an https URL on deployed hosts and http on local ones', () => {
    expect(managedSiteUrl('sites.example.com', 'ana')).toBe('https://sites.example.com/s/ana');
    expect(managedSiteUrl('Sites.Example.com:443', 'ana')).toBe('https://sites.example.com/s/ana');
    expect(managedSiteUrl('localhost:5173', 'ana')).toBe('http://localhost:5173/s/ana');
  });

  it('rejects hosts that are not a plain host and port, and invalid slugs', () => {
    expect(managedSiteUrl(null, 'ana')).toBeNull();
    expect(managedSiteUrl('evil.test/path', 'ana')).toBeNull();
    expect(managedSiteUrl('user@evil.test', 'ana')).toBeNull();
    expect(managedSiteUrl('sites.example.com', '../admin')).toBeNull();
  });
});
