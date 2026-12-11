import type { Metadata } from 'next';
import type { ReactNode } from 'react';

// Shared document shell for every administration page.
export const metadata: Metadata = { title: 'Document Translator administration' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
