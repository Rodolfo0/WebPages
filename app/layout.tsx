import type { Metadata } from 'next';
import { Archivo } from 'next/font/google';
import './globals.css';

// The width axis is the only thing that separates headlines from interface text.
const archivo = Archivo({
  variable: '--font-archivo',
  subsets: ['latin'],
  axes: ['wdth'],
});

export const metadata: Metadata = {
  title: 'Site Creator: arma y publica tu portafolio',
  description: 'Arma tu portafolio sección por sección y publícalo. Crea una cuenta o inicia sesión.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // Mantine resolves its font on the root element, so the variable cannot live on <body>.
    <html lang="es" className={archivo.variable}>
      <body className="antialiased">
        {children}
      </body>
    </html>
  );
}
