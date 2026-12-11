import { describe, expect, it } from '@jest/globals';
import { AppError } from './app-error';

// A4 changed the Jest transformer to @swc/jest with packages/testing/swc-options.cjs. The packages are
// built by tsc with `useDefineForClassFields: false` (packages/logger/tsconfig.json), so a subclass's
// `static readonly message = ...` is an assignment that runs the AppError setter and registers the text.
// The test transform must compile class fields the way the build does, or the tests run other semantics
// than the code that ships. Property: a subclass that only assigns its static message constructs, as it
// does in the tsc build.
class FieldOnlyError extends AppError {
  static override readonly message = 'class field semantics probe';
  readonly code = 'CLASS_FIELD_PROBE';
}

describe('class field semantics under the test transform', () => {
  it('a subclass that assigns its static message is registered, as in the tsc build', () => {
    expect(() => new FieldOnlyError()).not.toThrow();
    expect(new FieldOnlyError().message).toBe('class field semantics probe');
  });
});
