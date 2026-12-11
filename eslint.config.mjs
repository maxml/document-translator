/* Root config (flat). Workspaces import it and append their own blocks. */
import { createRequire } from 'node:module';
import js from '@eslint/js';
import nx from '@nx/eslint-plugin';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const require = createRequire(import.meta.url);

// One logger, one scrub: raw `pino` may be imported only inside packages/logger, so
// no second logger can bypass the final-line redaction.
// Workspaces that configure their own `no-restricted-imports` (apps/api) must repeat
// these two entries: ESLint replaces the rule per config block, it does not merge it.
const pinoImportRestriction = {
  name: 'pino',
  message: 'Create loggers with createLogger()/buildLoggerOptions() from the logger package.',
};
const pinoSubpathRestriction = {
  group: ['pino/*'],
  message: 'Create loggers with createLogger()/buildLoggerOptions() from the logger package.',
};

// T4 (specs/j-v2.md): log messages are string literals. A logger call (`logger.<level>(...)`,
// `x.logger.<level>(...)`, `log.<level>(...)`, `req.log.<level>(...)`) must pass a literal as its
// message: no template literal with an expression, no concatenation, no variable / member / call
// result, and no printf-style extra arguments (which interpolate into the message). Values go in
// the fields object, where the logger's field registry (T3) is the guarantee; this rule is
// feedback. Inline selectors rather than a plugin: a plugin needs an install step the generated
// projects would have to repeat, a `no-restricted-syntax` entry travels with this file.
const LOGGER_CALL =
  "CallExpression[callee.type='MemberExpression'][callee.property.name=/^(trace|debug|info|warn|error|fatal)$/]" +
  ':matches([callee.object.name=/^(logger|log)$/], [callee.object.property.name=/^(logger|log)$/])';
const NOT_LITERAL = (i) =>
  `:not([arguments.${i}.type='Literal']):not([arguments.${i}.type='TemplateLiteral'][arguments.${i}.expressions.length=0])`;
const T4_MESSAGE = 'Log messages must be string literals: put values in the fields object (T4).';
const loggerLiteralMessages = [
  {
    // one argument: the message itself (a lone fields object is allowed)
    selector: `${LOGGER_CALL}[arguments.length=1]${NOT_LITERAL(0)}:not([arguments.0.type='ObjectExpression'])`,
    message: T4_MESSAGE,
  },
  {
    // (message, ...interpolation): printf-style values land in the message text
    selector: `${LOGGER_CALL}[arguments.length>1]:matches([arguments.0.type='Literal'], [arguments.0.type='TemplateLiteral'])`,
    message: T4_MESSAGE,
  },
  {
    // (fields, message): the message is the second argument
    selector: `${LOGGER_CALL}[arguments.length>1]${NOT_LITERAL(0)}${NOT_LITERAL(1)}`,
    message: T4_MESSAGE,
  },
];

// The test-kit reachability rule (no-restricted-syntax) is defined once, in a shared module
// that apps/web/eslint.config.mjs also requires (the web config does not extend this one).
const testKitBoundary = require('./tools/eslint/test-kit-boundary.cjs');

export default [
  { ignores: ['**/node_modules/**', '**/dist/**', '**/.next/**', '**/coverage/**', '**/.nx/**'] },
  // ESLint 9 reports unused disable directives by default; eslintrc did not. Keep the old
  // behaviour: some directives guard rules that only a generated project turns on.
  { linterOptions: { reportUnusedDisableDirectives: 'off' } },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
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
              onlyDependOnLibsWithTags: ['type:lib', 'type:testing'],
            },
            {
              sourceTag: 'type:lib',
              onlyDependOnLibsWithTags: ['type:lib', 'type:testing'],
            },
            {
              sourceTag: 'type:tool',
              onlyDependOnLibsWithTags: ['type:lib', 'type:tool'],
            },
            {
              // The test kit depends on no other workspace project.
              sourceTag: 'type:testing',
              onlyDependOnLibsWithTags: ['type:testing'],
            },
            {
              sourceTag: 'scope:web',
              onlyDependOnLibsWithTags: ['scope:shared'],
            },
            {
              sourceTag: 'scope:api',
              onlyDependOnLibsWithTags: ['scope:shared', 'scope:auth', 'scope:testing'],
            },
            {
              sourceTag: 'scope:auth',
              onlyDependOnLibsWithTags: ['scope:shared', 'scope:testing'],
            },
            {
              sourceTag: 'scope:shared',
              onlyDependOnLibsWithTags: ['scope:shared', 'scope:testing'],
            },
            {
              sourceTag: 'scope:testing',
              onlyDependOnLibsWithTags: ['scope:testing'],
            },
          ],
        },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'warn',
      'no-restricted-imports': [
        'error',
        { paths: [pinoImportRestriction], patterns: [pinoSubpathRestriction] },
      ],
      // One `no-restricted-syntax` entry (a second key would silently replace the first):
      // nothing that ships may import the test kit or a test module (the real gate; the Nx
      // constraints above only keep `nx lint` green on the allowed test files), plus the T4
      // log-message literals rule.
      'no-restricted-syntax': [
        'error',
        ...testKitBoundary.restrictedSyntaxRule().slice(1),
        ...loggerLiteralMessages,
      ],
    },
  },
  // Test files (and the kit itself, and tools/) may import the kit and test modules.
  { files: testKitBoundary.ROOT_ALLOWED_GLOBS, rules: { 'no-restricted-syntax': 'off' } },
  {
    // Tests may build messages freely: the rule is for app and package source.
    files: ['**/*.test.ts', '**/*.spec.ts', '**/__tests__/**'],
    rules: { 'no-restricted-syntax': 'off' },
  },
  {
    // The logger package is the one place that builds pino loggers.
    files: ['packages/logger/**'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    files: ['**/*.js', '**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: { ...globals.node, ...globals.commonjs },
    },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
];
