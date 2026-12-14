import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  output: 'standalone',
  outputFileTracingRoot: join(here, '../../'),
  transpilePackages: ['@document-translator/ui'],
};
