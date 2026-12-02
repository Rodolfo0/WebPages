import { describe, expect, it } from 'vitest';
import { SLUG_MAX_LENGTH } from '../../../../shared/slug';
import {
  deriveProjectSlug,
  normalizeProjectSlug,
  parseCreateProjectInput,
  parseUpdateProjectInput,
  ProjectInputError,
} from '../../domain/project';

const LONG_NAME = 'Portafolio profesional de arquitectura y diseño interior de Ana Torres';

describe('normalizeProjectSlug', () => {
  it.each([
    ['Mi Portafolio', 'mi-portafolio'],
    ['ÁÉÑ ü', 'aen-u'],
    ['--a__b--', 'a-b'],
    ['ｆｕｌｌ', 'full'],
    ['a'.repeat(SLUG_MAX_LENGTH), 'a'.repeat(SLUG_MAX_LENGTH)],
  ])('turns %s into %s', (value, slug) => {
    expect(normalizeProjectSlug(value)).toBe(slug);
  });

  it.each(['', '   ', '---', '日本', 'a'.repeat(SLUG_MAX_LENGTH + 1)])('rejects %j', (value) => {
    expect(() => normalizeProjectSlug(value)).toThrow(ProjectInputError);
  });

  it.each([
    'admin', 'api', 'app', 'assets', 'auth', 'help', 'login', 'mail', 'messages', 'projects', 'public',
    'register', 's', 'settings', 'status', 'www',
  ])('reserves %s, however it is written', (slug) => {
    for (const value of [slug, slug.toUpperCase(), ` ${slug}/ `]) {
      expect(() => normalizeProjectSlug(value)).toThrow('reservado');
    }
    expect(normalizeProjectSlug(`${slug}-ana`)).toBe(`${slug}-ana`);
  });
});

describe('slugs of new and edited projects', () => {
  it('shortens the slug suggested for a long name, without a trailing hyphen', () => {
    const { slug } = parseCreateProjectInput({ name: LONG_NAME });
    expect(slug.length).toBeLessThanOrEqual(SLUG_MAX_LENGTH);
    expect(LONG_NAME.length).toBeGreaterThan(SLUG_MAX_LENGTH);
    expect(deriveProjectSlug(`${'a'.repeat(SLUG_MAX_LENGTH - 1)} b`)).toBe('a'.repeat(SLUG_MAX_LENGTH - 1));
  });

  it('never shortens a slug the person wrote', () => {
    expect(() => parseCreateProjectInput({ name: 'Ana', slug: 'a'.repeat(64) })).toThrow(ProjectInputError);
    expect(() => parseUpdateProjectInput({ slug: 'a'.repeat(64) })).toThrow(ProjectInputError);
  });

  it('leaves reserved words of an update to the server, which knows the current slug', () => {
    expect(parseUpdateProjectInput({ slug: 'Help' }).slug).toBe('help');
    expect(() => parseCreateProjectInput({ name: 'Ana', slug: 'Help' })).toThrow('reservado');
  });

  it('rejects a blank slug instead of ignoring it', () => {
    expect(() => parseUpdateProjectInput({ name: 'Ana', slug: '   ' })).toThrow(ProjectInputError);
    expect(() => parseCreateProjectInput({ name: 'Ana', slug: '' })).toThrow(ProjectInputError);
    expect(parseUpdateProjectInput({ name: 'Ana' }).slug).toBeUndefined();
  });
});
