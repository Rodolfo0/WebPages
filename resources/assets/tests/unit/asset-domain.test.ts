import { describe, expect, it } from 'vitest';
import {
  assetObjectKey,
  AssetInputError,
  MAX_ASSET_SIZE,
  validateAssetFilename,
  validateAssetImageDimensions,
  validateAssetUpload,
} from '../../domain/asset';

/** A file whose reported size is `size` without allocating it. */
function fileOfSize(size: number, type = 'image/png', name = 'photo.png') {
  const file = new File(['x'], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

/** Smallest PNG header the dimension reader accepts. */
function pngHeader(width: number, height: number) {
  const bytes = new Uint8Array(24);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

describe('asset upload domain', () => {
  it.each([
    ['image/gif', 'photo.gif'],
    ['image/svg+xml', 'logo.svg'],
    ['text/html', 'page.html'],
    ['application/javascript', 'app.js'],
    ['application/octet-stream', 'photo.png'],
    ['', 'photo.png'],
  ])('rejects the type %j', (type, name) => {
    expect(() => validateAssetUpload(new File(['image'], name, { type }))).toThrow(AssetInputError);
  });

  it('rejects empty images', () => {
    expect(() => validateAssetUpload(new File([], 'empty.png', { type: 'image/png' }))).toThrow('El archivo está vacío.');
  });

  it('rejects images over 10 MiB with 413 and accepts the limit', () => {
    const error = (() => {
      try {
        validateAssetUpload(fileOfSize(MAX_ASSET_SIZE + 1));
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(AssetInputError);
    expect((error as AssetInputError).status).toBe(413);
    expect(() => validateAssetUpload(fileOfSize(MAX_ASSET_SIZE))).not.toThrow();
  });

  it('rejects content that does not match the declared format', () => {
    const html = new TextEncoder().encode('<html><script>alert(1)</script></html>');
    expect(() => validateAssetImageDimensions('image/png', html)).toThrow(AssetInputError);
    expect(() => validateAssetImageDimensions('image/jpeg', pngHeader(10, 10))).toThrow(AssetInputError);
    expect(() => validateAssetImageDimensions('image/svg+xml', pngHeader(10, 10))).toThrow(AssetInputError);
    expect(validateAssetImageDimensions('image/png', pngHeader(10, 20))).toEqual({ width: 10, height: 20 });
  });

  it('rejects images over the maximum dimensions', () => {
    expect(() => validateAssetImageDimensions('image/png', pngHeader(8193, 10))).toThrow(AssetInputError);
    expect(() => validateAssetImageDimensions('image/png', pngHeader(8000, 8000))).toThrow(AssetInputError);
    expect(() => validateAssetImageDimensions('image/png', pngHeader(0, 10))).toThrow(AssetInputError);
  });

  it('validates new filenames', () => {
    expect(validateAssetFilename('  Retrato.png ')).toBe('Retrato.png');
    expect(() => validateAssetFilename('')).toThrow(AssetInputError);
    expect(() => validateAssetFilename(42)).toThrow(AssetInputError);
    expect(() => validateAssetFilename('a'.repeat(256))).toThrow(AssetInputError);
    expect(() => validateAssetFilename('foto\u0000.png')).toThrow(AssetInputError);
    expect(() => validateAssetFilename('foto\n.png')).toThrow(AssetInputError);
  });

  it('generates a project-scoped key without trusting the filename', () => {
    const key = assetObjectKey('project-1', 'asset-1', 'image/png');
    expect(key).toBe('projects/project-1/asset-1.png');
  });
});
