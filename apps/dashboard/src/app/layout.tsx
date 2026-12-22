import type { ReactNode } from 'react';
import './globals.css';

export const metadata = { title: 'Otto', robots: { index: false, follow: false } };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // Browser extensions (Scribe, password managers) add attributes to <html>
    // before React loads. This ignores those on this one tag only.
    <html lang="en-GB" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
