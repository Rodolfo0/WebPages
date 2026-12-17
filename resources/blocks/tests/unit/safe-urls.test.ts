import { describe, expect, it } from 'vitest';
import { blockUrlSchema, optionalBlockUrlSchema } from '../../domain/shared-props';
import { portfolioBlockRegistry } from '../../ui/portfolio';
import type { JsonValue } from '../../../site-document';

const UNSAFE_URLS = [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  '  javascript:alert(1)',
  'java\tscript:alert(1)',
  '\u0000javascript:alert(1)',
  'vbscript:msgbox(1)',
  'data:text/html,<script>alert(1)</script>',
  'file:///etc/passwd',
  'ftp://example.com',
  'mailto:ana@example.com',
  'example.com',
  'https//example.com',
];

const SAFE_URLS = ['https://example.com/a?b=c#d', 'http://example.com', '/proyectos', '#contacto', 'HTTPS://EXAMPLE.COM'];

/** Paths of every prop whose name says it holds a URL, including items of nested lists. */
function urlPaths(value: JsonValue, path: (string | number)[] = []): (string | number)[][] {
  if (Array.isArray(value)) return value.flatMap((item, index) => urlPaths(item, [...path, index]));
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) => (
    /url$/i.test(key) && typeof child === 'string' ? [[...path, key]] : urlPaths(child, [...path, key])
  ));
}

function withValue(props: Record<string, JsonValue>, path: (string | number)[], value: string) {
  const next = structuredClone(props) as Record<string, JsonValue>;
  let target = next as Record<string | number, JsonValue>;
  for (const segment of path.slice(0, -1)) target = target[segment] as Record<string | number, JsonValue>;
  target[path.at(-1)!] = value;
  return next;
}

describe('safe block URLs', () => {
  it.each(UNSAFE_URLS)('rejects %j', (url) => {
    expect(blockUrlSchema.safeParse(url).success).toBe(false);
    expect(optionalBlockUrlSchema.safeParse(url).success).toBe(false);
  });

  it.each(SAFE_URLS)('accepts %j', (url) => {
    expect(blockUrlSchema.safeParse(url).success).toBe(true);
  });

  it('accepts an empty optional link and rejects one over 2048 characters', () => {
    expect(optionalBlockUrlSchema.parse('')).toBe('');
    expect(blockUrlSchema.safeParse(`https://example.com/${'a'.repeat(2048)}`).success).toBe(false);
  });

  const blocksWithUrls = [...portfolioBlockRegistry.values()]
    .map((definition) => ({ definition, paths: urlPaths(definition.defaultProps) }))
    .filter(({ paths }) => paths.length > 0);

  it('finds the URL props of the registered blocks', () => {
    expect(blocksWithUrls.map(({ definition }) => definition.type).length).toBeGreaterThan(0);
  });

  it.each(blocksWithUrls.map(({ definition, paths }) => [definition.type, definition, paths] as const))(
    'the %s block rejects unsafe protocols in every URL prop',
    (_type, definition, paths) => {
      for (const path of paths) {
        for (const url of ['javascript:alert(1)', 'data:text/html,x', 'vbscript:x']) {
          const result = definition.propsSchema.safeParse(withValue(definition.defaultProps, path, url));
          expect(result.success, `${path.join('.')} accepted ${url}`).toBe(false);
        }
      }
    },
  );
});
