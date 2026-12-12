import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nx from '@nx/eslint-plugin';
import prettier from 'eslint-config-prettier';
import nextVitals from 'eslint-config-next/core-web-vitals';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
// Same rule as the root config (this config does not extend it, so root rules never reach it).
const testKitBoundary = require('../../tools/eslint/test-kit-boundary.cjs');

// Absolute path to an FSD layer dir, so the boundary zones are independent of
// ESLint's cwd (root `nx run-many` vs. `eslint` run inside this project).
const layer = (name) => path.join(here, 'src', 'layers', name);

// FSD layers, top -> bottom. Imports may only flow downward (ADR-0005 §3, §6):
//   app(Next routes) -> app -> views -> widgets -> features -> entities -> shared
// `import/no-restricted-paths` forbids a file in `target` from importing any
// `from` layer (a layer at or above it). The `@/*` -> `src/*` alias is resolved
// by eslint-import-resolver-typescript (configured by eslint-config-next via
// this project's tsconfig.json), so aliased imports are checked too.
//
// Note: this enforces the *layer* dependency rule. Public-API access and
// no-cross-slice-import-within-a-layer are enforced by Steiger (`pnpm lint:fsd`).
const LAYERS_TOP_TO_BOTTOM = ['app', 'views', 'widgets', 'features', 'entities', 'shared'];

const zones = LAYERS_TOP_TO_BOTTOM.flatMap((name, idx) => {
  const upper = LAYERS_TOP_TO_BOTTOM.slice(0, idx);
  if (upper.length === 0) return [];
  return [
    {
      target: layer(name),
      from: upper.map(layer),
      message: `FSD boundary: \`${name}\` may not import from an upper layer (imports flow downward only).`,
    },
  ];
});

export default [
  // eslint-config-next ignores .next, out, build and next-env.d.ts itself.
  ...nextVitals,
  prettier,
  // ESLint 9 reports unused disable directives by default; the old config did not.
  { linterOptions: { reportUnusedDisableDirectives: 'off' } },
  {
    plugins: { '@nx': nx },
    rules: {
      '@nx/enforce-module-boundaries': [
        'error',
        {
          enforceBuildableLibDependency: false,
          allow: [],
          depConstraints: [
            {
              sourceTag: 'type:app',
              onlyDependOnLibsWithTags: ['type:lib'],
            },
            {
              sourceTag: 'scope:web',
              onlyDependOnLibsWithTags: ['scope:shared', 'scope:ui'],
            },
          ],
        },
      ],
      'import/no-restricted-paths': ['error', { zones }],
      // Nothing that ships may import the test kit or a test module (shared selector list).
      'no-restricted-syntax': testKitBoundary.restrictedSyntaxRule(),
    },
  },
  // Web test files may import test modules; e2e/ and proxy.ts are NOT allowed.
  { files: testKitBoundary.WEB_ALLOWED_GLOBS, rules: { 'no-restricted-syntax': 'off' } },
];
