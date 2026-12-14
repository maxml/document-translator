import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getMessages, setRequestLocale } from 'next-intl/server';
import { RootDocument } from '@document-translator/ui';
import { Providers } from '@/layers/app/providers';
import { routing } from '@/layers/shared/config';
import '../globals.css';

export const metadata: Metadata = {
  title: 'Document Translator',
  description: 'Translate a PDF or Markdown document into another language.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

// Pre-render the known locales (ADR-0005 §6). Requests for any other first segment
// are rejected by `notFound()` below.
export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

// Locale-aware root layout (ADR-0005 §3.1 Variant A: `app/**` stays Next-routes-only
// and thin). With the `[locale]` segment this is the topmost layout, so it returns the
// `RootDocument` of the interface package, which owns `<html>`/`<body>`; `global-error.tsx`
// stays at `app/` to catch errors thrown here.
export default async function LocaleLayout(props: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await props.params;
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  // Opt into static rendering for next-intl; must run before any translation lookup.
  setRequestLocale(locale);
  const messages = await getMessages();

  return (
    <RootDocument lang={locale}>
      {/* FSD `app` layer providers (i18n + TanStack Query + Devtools). */}
      <Providers locale={locale} messages={messages}>
        {props.children}
      </Providers>
    </RootDocument>
  );
}
