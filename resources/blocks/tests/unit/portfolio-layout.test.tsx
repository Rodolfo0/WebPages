// @vitest-environment jsdom
import React from 'react';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_THEME_TOKENS } from '../../../site-document';
import { portfolioBlockRegistry, requireBlock } from '../../index';

afterEach(cleanup);

function renderBlock(type: string, props = {}) {
  const definition = requireBlock(portfolioBlockRegistry, type);
  const Block = definition.reactComponent;
  return render(
    <Block blockId="block-1" theme={DEFAULT_THEME_TOKENS} props={{ ...definition.defaultProps, ...props }} />,
  );
}

describe('portfolio block layout', () => {
  it('renders the hero photo and eyebrow before its only heading', () => {
    renderBlock('hero', { imageAssetId: 'asset-1', imageAlt: 'Retrato' });

    const heading = screen.getByRole('heading', { level: 1 });
    for (const element of [screen.getByAltText('Retrato'), screen.getByText('Portafolio')]) {
      expect(element.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(screen.getAllByRole('heading')).toHaveLength(1);
    expect(screen.getByRole('region', { name: heading.textContent! })).toBeInTheDocument();
  });

  it('keeps the footer title only as an accessible name', () => {
    renderBlock('footer');

    expect(screen.getByRole('region', { name: 'Pie de página' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pie de página' }).className).toMatch(/visuallyHidden/);
  });
});
