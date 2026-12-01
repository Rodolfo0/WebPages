'use client';

import { MantineProvider, createTheme, type MantineColorsTuple } from '@mantine/core';
import type { ReactNode } from 'react';

// Shade 7 is `--accent` in app/globals.css and the one filled controls use.
const petroleo: MantineColorsTuple = [
  '#e3f1f5', '#c5e1ea', '#97c9d8', '#66adc3', '#3d90aa',
  '#237490', '#145d77', '#0b4a5e', '#073745', '#04252f',
];

const fontFamily = 'var(--font-archivo), Arial, Helvetica, sans-serif';

const theme = createTheme({
  colors: { petroleo },
  primaryColor: 'petroleo',
  primaryShade: 7,
  defaultRadius: 'md',
  fontFamily,
  headings: {
    fontFamily,
    fontWeight: '650',
  },
});

export default function ProjectsAppProvider({ children }: { children: ReactNode }) {
  return <MantineProvider theme={theme}>{children}</MantineProvider>;
}
