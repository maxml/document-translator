import type { ReactNode } from 'react';

export interface RootDocumentProps {
  lang: string;
  children: ReactNode;
}

// The html and body elements the framework requires of a root layout, so no file of an application renders them.
export function RootDocument({ lang, children }: RootDocumentProps) {
  return (
    <html lang={lang}>
      <body className="min-h-screen bg-page font-body text-body text-fg antialiased">{children}</body>
    </html>
  );
}
