import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'Diveredu — la capa de verificación del aprendizaje',
    template: '%s · Diveredu',
  },
  description:
    'El contenido educativo se volvió gratis e infinito. La prueba de que alguien aprendió, no. ' +
    'Diveredu construye esa prueba.',
  openGraph: {
    type: 'website',
    locale: 'es_PE',
    siteName: 'Diveredu',
  },
  robots: { index: true, follow: true },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es-PE">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
