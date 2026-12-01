// @vitest-environment jsdom

import React from 'react';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import SiteNotFound from '../../ui/site-not-found';
import SitePlaceholder from '../../ui/site-placeholder';

afterEach(cleanup);

describe('public pages', () => {
  it('explains that the site is not available and offers a way out', () => {
    render(<SiteNotFound />);
    expect(screen.getByRole('heading', { level: 1, name: 'Página no disponible' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ir al inicio' })).toHaveAttribute('href', '/');
  });

  it('shows the published title as plain text', () => {
    const { container } = render(<SitePlaceholder title={'<img src=x onerror="alert(1)">'} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('<img src=x onerror="alert(1)">');
    expect(container.querySelector('img')).toBeNull();
  });
});
