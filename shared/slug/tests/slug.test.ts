import { describe, expect, it } from 'vitest';
import { isSlug, SLUG_MAX_LENGTH } from '..';

describe('isSlug', () => {
  it.each(['a', '1', 'ana', 'ana-torres', 'a-1-b', 'api', 'a'.repeat(SLUG_MAX_LENGTH)])('accepts %s', (slug) => {
    expect(isSlug(slug)).toBe(true);
  });

  it.each([
    '', ' ', 'Ana', 'ana torres', 'ana_torres', '-ana', 'ana-', 'ana--torres', 'añá', '日本', 'ａｎａ',
    '../api', 'ana/otra', 'ana%2Dtorres', 'ana\n', 'a'.repeat(SLUG_MAX_LENGTH + 1),
  ])('rejects %j', (slug) => {
    expect(isSlug(slug)).toBe(false);
  });
});
