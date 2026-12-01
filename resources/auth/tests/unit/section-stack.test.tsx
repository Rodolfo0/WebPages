// @vitest-environment jsdom
import React from 'react';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import SectionStack from '../../ui/section-stack';

afterEach(cleanup);

function tabOrder() {
  return screen.getAllByRole('button', { hidden: true })
    .filter((button) => button.hasAttribute('aria-expanded'))
    .map((button) => button.textContent);
}

describe('SectionStack', () => {
  it('opens one section at a time', () => {
    render(<SectionStack />);
    expect(screen.getByRole('button', { name: 'Presentación' })).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Proyectos' }));

    expect(screen.getByRole('button', { name: 'Proyectos' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Presentación' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('moves a section, announces its position and keeps focus on the pressed button', () => {
    render(<SectionStack />);
    fireEvent.click(screen.getByRole('button', { name: 'Proyectos' }));
    const up = screen.getByRole('button', { name: 'Subir Proyectos' });

    fireEvent.click(up);

    expect(tabOrder()).toEqual(['Presentación', 'Proyectos', 'Experiencia', 'Contacto']);
    expect(screen.getByText('Proyectos está ahora en la posición 2 de 4.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Subir Proyectos' })).toHaveFocus();
  });

  it('does not move the first section further up', () => {
    render(<SectionStack />);
    const up = screen.getByRole('button', { name: 'Subir Presentación' });
    expect(up).toHaveAttribute('aria-disabled', 'true');

    fireEvent.click(up);

    expect(tabOrder()).toEqual(['Presentación', 'Experiencia', 'Proyectos', 'Contacto']);
  });
});
