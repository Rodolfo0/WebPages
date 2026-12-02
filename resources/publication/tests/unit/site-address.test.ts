import { describe, expect, it } from 'vitest';
import { addressCandidates, managedPathPrefix, normalizeHostname, pagePathWithin } from '../..';

describe('normalizeHostname', () => {
  it.each([
    ['WWW.Estudio-Ejemplo.com', 'www.estudio-ejemplo.com'],
    ['misitio.com.', 'misitio.com'],
    ['ana.producto.com', 'ana.producto.com'],
  ])('normalizes %j', (input, expected) => {
    expect(normalizeHostname(input)).toBe(expected);
  });

  it.each([null, undefined, '', 'localhost', '127.0.0.1', '[::1]', 'mi_sitio.com', '-ana.com', 'ana..com', `${'a'.repeat(64)}.com`])(
    'treats %j as a host without custom domains',
    (input) => {
      expect(normalizeHostname(input)).toBeNull();
    },
  );
});

describe('addressCandidates', () => {
  it('lists every prefix a custom domain could own, from the root', () => {
    expect(addressCandidates('/portafolio/proyectos/uno/dos')).toEqual({
      prefixes: ['/', '/portafolio', '/portafolio/proyectos', '/portafolio/proyectos/uno'],
      managedPrefix: null,
    });
  });

  it('stops at the first segment no prefix can contain', () => {
    expect(addressCandidates('/Portafolio/uno').prefixes).toEqual(['/']);
    expect(addressCandidates('/portafolio/%C3%A1na/uno').prefixes).toEqual(['/', '/portafolio']);
  });

  it('recognizes managed addresses and their pages', () => {
    expect(addressCandidates('/s/ana')).toEqual({ prefixes: ['/', '/s', '/s/ana'], managedPrefix: '/s/ana' });
    expect(addressCandidates('/s/ana/blog').managedPrefix).toBe(managedPathPrefix('ana'));
  });

  it.each(['/', '/s', '/s/', '/s/Ana', '/s/-ana', '/sitio/ana', `/s/${'a'.repeat(64)}`])(
    'finds no managed address in %j',
    (pathname) => {
      expect(addressCandidates(pathname).managedPrefix).toBeNull();
    },
  );
});

describe('pagePathWithin', () => {
  it.each([
    ['/', '/', '/'],
    ['/', '/blog/uno', '/blog/uno'],
    ['/s/ana', '/s/ana', '/'],
    ['/s/ana', '/s/ana/', '/'],
    ['/s/ana', '/s/ana/blog', '/blog'],
    ['/portafolio', '/portafolio/proyectos/uno', '/proyectos/uno'],
  ])('reads the page of prefix %j in %j', (prefix, pathname, expected) => {
    expect(pagePathWithin(prefix, pathname)).toBe(expected);
  });
});
