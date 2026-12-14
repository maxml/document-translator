// The lint layer of the "test kit never ships" guard (spec k-testing 4.A layer 1).
//
// ONE definition, required by BOTH the root `eslint.config.mjs` and `apps/web/eslint.config.mjs`
// (the web config is its own flat config, so the root rule never reaches it). Two copies could
// drift, so there is only this module.
//
// The mechanism is `no-restricted-syntax`, not `no-restricted-imports`: a per-directory
// override of `no-restricted-imports` REPLACES the rule's config (apps/api turns it off for
// src/db, src/redis and src/queue), so a restriction placed there would vanish exactly in the
// directories that use the kit.
//
// It forbids, outside the allowed test globs:
//   1. any string (or template string) that names the kit package or its directory: this
//      covers import / export-from / require / import() / `import x = require()` /
//      `typeof import()` / createRequire / jest.requireActual / a specifier kept in a constant,
//      because the specifier text itself is the bad value;
//   2. any import form whose relative specifier points at a test-glob module (a spec/test
//      file, an `__tests__` or `test-support` directory): a production file may not launder
//      the kit through an allowed test helper.
// The textual scan test, the manifest test and the runtime guard back this up for what
// ESLint cannot stop (an `eslint-disable` comment).

// The package name is the ONLY place the scope appears (a generated project renames it here,
// see the metadata dimension); the selectors below are derived from it.
const KIT_PACKAGE = '@document-translator/testing';

// `/` is written \x2f because esquery regex literals cannot contain a slash.
const regexSource = (text) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\//g, String.raw`\x2f`);
const KIT_SPECIFIER = String.raw`(^|\x2f)(${regexSource(KIT_PACKAGE)}|packages\x2ftesting)($|\x2f)|^(\.\.\x2f)+testing($|\x2f)`;
const TEST_MODULE_SPECIFIER = String.raw`^\.{1,2}(\x2f.*)?(\.(test|spec)(\.[cm]?[jt]sx?)?|\x2f__tests__(\x2f.*)?|\x2ftest-support(\x2f.*)?)$`;

const KIT_MESSAGE = `${KIT_PACKAGE} is test-only. Import it only from test files (*.test.ts, *.spec.ts, __tests__/**) and never from code that ships.`;
const TEST_MODULE_MESSAGE =
  'Production code must not import a test file or an __tests__ / test-support module.';

const IMPORT_FORMS = [
  'ImportDeclaration[source.value=/%RE%/]',
  'ExportAllDeclaration[source.value=/%RE%/]',
  'ExportNamedDeclaration[source.value=/%RE%/]',
  'ImportExpression[source.value=/%RE%/]',
  "CallExpression[callee.name='require'][arguments.0.value=/%RE%/]",
  'TSImportEqualsDeclaration[moduleReference.expression.value=/%RE%/]',
];

const restrictedSyntax = [
  { selector: `Literal[value=/${KIT_SPECIFIER}/]`, message: KIT_MESSAGE },
  { selector: `TemplateElement[value.cooked=/${KIT_SPECIFIER}/]`, message: KIT_MESSAGE },
  ...IMPORT_FORMS.map((form) => ({
    selector: form.replace('%RE%', TEST_MODULE_SPECIFIER),
    message: TEST_MODULE_MESSAGE,
  })),
];

// Files allowed to import the kit and test modules (spec 4.A.1). Every one of them is also
// excluded from the production build tsconfigs.
//
// ESLint resolves an override's `files` against the directory of the config that EXTENDS the
// root (apps/api/eslint.config.mjs, apps/worker/eslint.config.mjs), not the root's own directory, so
// the root override carries each app glob twice: workspace-relative (files linted through the
// root config: packages/*, tools/) and app-relative (files linted through an app config).
// An app-relative pattern matches nothing at the workspace root (no top-level src/, app/, lib/).
const ROOT_ALLOWED_GLOBS = [
  'apps/*/{src,app,lib}/**/*.{test,spec}.{ts,tsx}',
  'apps/*/{src,app,lib}/**/__tests__/**/*.{ts,tsx}',
  '{src,app,lib}/**/*.{test,spec}.{ts,tsx}',
  '{src,app,lib}/**/__tests__/**/*.{ts,tsx}',
  'packages/*/src/**/*.{test,spec}.ts',
  'packages/testing/**',
  'tools/**',
  // The integration jest configs map the kit to its source and run its globalSetup. They are
  // never imported or built (an app's tsconfig includes only src/).
  'apps/*/jest.integration.config.js',
  'jest.integration.config.js',
];
const WEB_ALLOWED_GLOBS = [
  '{src,app,lib}/**/*.{test,spec}.{ts,tsx}',
  '{src,app,lib}/**/__tests__/**/*.{ts,tsx}',
];

function restrictedSyntaxRule() {
  return ['error', ...restrictedSyntax];
}

module.exports = {
  KIT_PACKAGE,
  restrictedSyntaxRule,
  ROOT_ALLOWED_GLOBS,
  WEB_ALLOWED_GLOBS,
};
