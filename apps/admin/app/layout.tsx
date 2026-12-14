import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { RootDocument } from '@document-translator/ui';
import './globals.css';

// Shared document shell for every administration page.
export const metadata: Metadata = { title: 'Document Translator administration' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <RootDocument lang="en">{children}</RootDocument>;
}
