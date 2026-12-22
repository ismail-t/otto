import type { ReactNode } from 'react';
import './globals.css';

export const metadata = { title: 'Otto', robots: { index: false, follow: false } };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-GB">
      <body>{children}</body>
    </html>
  );
}
