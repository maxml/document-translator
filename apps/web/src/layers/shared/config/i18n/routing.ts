import { defineRouting } from 'next-intl/routing';

// Single source of truth for the app's locales and routing strategy (ADR-0005 §6:
// next-intl on web). `localePrefix` defaults to `'always'`, so every URL is
// locale-prefixed (`/en/...`) and `/` redirects to the default locale.
//
// The interface is English only: the font covers Cyrillic so document text and
// names display correctly, but the interface language is not translated.
export const routing = defineRouting({
  locales: ['en'],
  defaultLocale: 'en',
});

export const locales = routing.locales;
export const defaultLocale = routing.defaultLocale;
export type Locale = (typeof routing.locales)[number];
