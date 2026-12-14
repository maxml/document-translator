import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import createNextIntlPlugin from 'next-intl/plugin';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Point the next-intl plugin at the request config living in the FSD
// `shared/config` segment (ADR-0005 §6, §7) instead of its default `./i18n/request`.
const withNextIntl = createNextIntlPlugin('./src/layers/shared/config/i18n/request.ts');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  outputFileTracingRoot: join(__dirname, '../../'),
  // The interface package ships TypeScript sources, so the framework compiles it with the application.
  transpilePackages: ['@document-translator/shared-types', '@document-translator/ui'],
};

export default withNextIntl(nextConfig);
