/**
 * The options of the @swc/jest transform used by every project. @swc/jest strips types and does no type
 * check, so a test run costs the time of the tests and nothing else. Types are checked by the `typecheck`
 * target of each project (`tsc --noEmit`). Decorator metadata is on because the Nest applications need it.
 */
module.exports = {
  jsc: {
    target: 'es2022',
    parser: { syntax: 'typescript', decorators: true },
    transform: { legacyDecorator: true, decoratorMetadata: true },
  },
  module: { type: 'commonjs' },
};
