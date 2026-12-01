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
  title: 'Acceso a tu cuenta',
  description: 'Regístrate, inicia sesión y recupera el acceso a tu cuenta.',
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
