import { AppError, serializeError } from './index';

// J4 (specs/j-v3.md), the TYPE half. Each AppError subclass declares one `static readonly
// message`; the constructor takes no message argument. An interpolating subclass is a type
// error. This file is kept apart from the runtime rows (j-v3-logger.test.ts): ts-jest compiles
// a file whole, and on the current code (constructor(message: string)) every line below that
// uses the J4 form is a type error, so the file is red until J4 lands.
//
// Mutation for J4 (reviewer): give AppError back `constructor(message: string)`. The
// `new Fixed()` line is then an error ("Expected 1 arguments") and the `@ts-expect-error`
// below is unused: the file fails to compile.

class Fixed extends AppError {
  static readonly message = 'j4 fixed type text';
  readonly code = 'J4_FIXED';
}

class Interpolating extends AppError {
  static readonly message = 'j4 interpolating type text';
  readonly code = 'J4_INTERP';
  constructor(who: string) {
    // @ts-expect-error J4: the base constructor takes no message argument, so text built from `who` cannot be passed
    super(`no account for ${who}`);
  }
}

describe('J4: a subclass declares one static message and the constructor takes none', () => {
  it('constructs with no argument and carries the static text', () => {
    const e = new Fixed();
    expect(e.message).toBe('j4 fixed type text');
    expect(e.name).toBe('Fixed');
    expect(e).toBeInstanceOf(AppError);
  });

  it('serializeError writes the static text for it', () => {
    expect(serializeError(new Fixed()).message).toBe('j4 fixed type text');
  });

  it('an interpolating subclass never carries the interpolated text (it throws or keeps the static text)', () => {
    let built: Error | undefined;
    try {
      built = new Interpolating('rvj3-types@victim.example');
    } catch {
      return; // refused at construction: the runtime check at registration (J4)
    }
    expect(built.message).not.toContain('rvj3-types@victim.example');
    expect(built.message).toBe('j4 interpolating type text');
  });
});
