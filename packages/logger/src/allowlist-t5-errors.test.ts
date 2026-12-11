/* eslint-disable @typescript-eslint/no-explicit-any */
import { AppError, createLogger } from './index';

// Restart v2 (specs/j-v2.md), rule T5: errors are logged as {name, code, stack frames
// (file:line:col only)}. `message` is written only for error classes on an allow-list (the
// the project's own AppError subclasses with fixed messages). `cause` and `AggregateError.errors`
// follow the same rule, recursively.
//
// Shape tolerance, on purpose: the name may be under `name` or under pino's `type` (the
// shared-types LogLine contract names it `type`); a `message` key may exist if its value is
// not the original text (the LogLine contract requires the key). The tests decide on the
// absence of the original message text and on the fields, not on one spelling.

function capture() {
  const raw: string[] = [];
  const logger = createLogger({ level: 'trace', name: 'test-service' }, {
    write: (chunk: string) => void raw.push(chunk),
  } as never);
  return {
    logger,
    raw: () => raw.join(''),
    lines: () =>
      raw
        .join('')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Record<string, any>),
  };
}

const nameOf = (e: Record<string, any> | undefined): unknown => e?.name ?? e?.type;

describe('T5: a plain Error is logged as name, code and stack frames, never its message', () => {
  it('drops the message text (a non-sensitive-looking message is still free text)', () => {
    const { logger, raw, lines } = capture();
    logger.error(
      { err: new Error('connect failed for host db.internal.example user svc_plain') },
      'x',
    );
    expect(raw()).not.toContain('db.internal.example');
    expect(raw()).not.toContain('svc_plain');
    expect(nameOf(lines()[0]?.err)).toBe('Error');
  });

  it('keeps a well-formed code and drops a code that is not a token', () => {
    const { logger, lines } = capture();
    logger.error({ err: Object.assign(new Error('m'), { code: 'ECONNREFUSED' }) }, 'a');
    logger.error({ err: Object.assign(new Error('m'), { code: 'x=LEAK_T5_CODE y' }) }, 'b');
    const out = lines();
    expect(out[0]?.err.code).toBe('ECONNREFUSED');
    expect(JSON.stringify(out[1]?.err)).not.toContain('LEAK_T5_CODE');
  });

  it('writes no own property of the error other than name, code and the stack', () => {
    const { logger, lines, raw } = capture();
    const err = Object.assign(new Error('m'), {
      code: 'E_X',
      config: { url: 'https://h.example/p?plain=1', data: 'body-plain-text' },
      response: { status: 500, data: 'response-plain-text' },
      extra: 'extra-plain-text',
    });
    logger.error({ err }, 'x');
    for (const text of [
      'h.example',
      'body-plain-text',
      'response-plain-text',
      'extra-plain-text',
    ]) {
      expect(raw()).not.toContain(text);
    }
    const keys = Object.keys(lines()[0]?.err ?? {});
    const allowed = new Set(['name', 'type', 'code', 'stack', 'message', 'cause', 'errors']);
    expect(keys.filter((k) => !allowed.has(k))).toEqual([]);
  });

  // Superseded (ruling W1): the row logged a plain Error and expected frames. Frames are logged
  // ONLY for an AppError subclass (restamped from its fixed text); every other error logs none.
  it('a plain Error logs no stack, and an error with a code logs its code but no stack', () => {
    const { logger, lines, raw } = capture();
    logger.error({ err: new Error('stack-header-plain-message') }, 'x');
    logger.error(
      { err: Object.assign(new Error('coded-plain-message'), { code: 'ECONNREFUSED' }) },
      'y',
    );
    const [plain, coded] = lines();
    expect(plain?.err.stack).toBeUndefined();
    expect(coded?.err.code).toBe('ECONNREFUSED');
    expect(coded?.err.stack).toBeUndefined();
    expect(raw()).not.toContain('plain-message');
  });

  it('writes the stack of an AppError as frames only: no header line carrying the message', () => {
    const { logger, lines } = capture();
    const message = 'stack-header-fixed-message';
    const Fixed = class extends (AppError as any) {
      static readonly message = message;
      readonly code = 'T5_STACK';
      constructor() {
        super();
      }
    };
    logger.error({ err: new Fixed() }, 'x');
    const stack = lines()[0]?.err.stack as string;
    expect(typeof stack).toBe('string');
    expect(stack).not.toContain(message);
    const frameLines = stack.split('\n').filter((l) => l.trim().length > 0);
    expect(frameLines.length).toBeGreaterThan(0);
    for (const l of frameLines) {
      expect(l.trim()).toMatch(/^(at |[^\s()]+:\d+:\d+$)/);
    }
  });

  it('applies the same rule to an Error under any key, at any depth', () => {
    const { logger, raw } = capture();
    logger.error({ error: new Error('under-error-key-plain') }, 'a');
    logger.error({ ctx: { inner: { e: new Error('deep-error-plain') } } }, 'b');
    expect(raw()).not.toContain('under-error-key-plain');
    expect(raw()).not.toContain('deep-error-plain');
  });

  it('does not log a thrown non-Error text', () => {
    const { logger, raw } = capture();
    logger.error({ err: 'thrown plain string failure' }, 'x');
    expect(raw()).not.toContain('thrown plain string failure');
  });
});

describe('T5: the message allow-list is by class identity, not by a name the caller can set', () => {
  it('does not log the message of an error that only claims the name AppError', () => {
    class AppError extends Error {
      constructor(message: string) {
        super(message);
        this.name = 'AppError';
      }
    }
    const { logger, raw } = capture();
    logger.error({ err: new AppError('fixed-looking-impersonated-message') }, 'x');
    expect(raw()).not.toContain('fixed-looking-impersonated-message');
  });

  it('does not log the message of a plain Error whose name was set to an allow-listed-looking one', () => {
    const { logger, raw } = capture();
    logger.error(
      { err: Object.assign(new Error('renamed-plain-message'), { name: 'AppError' }) },
      'x',
    );
    expect(raw()).not.toContain('renamed-plain-message');
  });
});

describe('T5: cause and AggregateError.errors follow the same rule, recursively', () => {
  it('keeps the cause as name and frames, without its message or own properties', () => {
    const { logger, raw, lines } = capture();
    const inner = Object.assign(new TypeError('inner-plain-message'), {
      secretish: 'inner-prop-plain',
    });
    const mid = new Error('mid-plain-message', { cause: inner });
    const outer = new Error('outer-plain-message', { cause: mid });
    logger.error({ err: outer }, 'x');
    for (const text of [
      'inner-plain-message',
      'inner-prop-plain',
      'mid-plain-message',
      'outer-plain-message',
    ]) {
      expect(raw()).not.toContain(text);
    }
    const err = lines()[0]?.err as Record<string, any>;
    expect(nameOf(err.cause)).toBe('Error');
    expect(nameOf(err.cause?.cause)).toBe('TypeError');
  });

  it('keeps AggregateError.errors as names and frames, without their messages', () => {
    const { logger, raw, lines } = capture();
    const agg = new AggregateError(
      [new RangeError('agg-one-plain'), new SyntaxError('agg-two-plain')],
      'agg-top-plain',
    );
    logger.error({ err: agg }, 'x');
    for (const text of ['agg-one-plain', 'agg-two-plain', 'agg-top-plain']) {
      expect(raw()).not.toContain(text);
    }
    const err = lines()[0]?.err as Record<string, any>;
    expect(nameOf(err)).toBe('AggregateError');
    expect(Array.isArray(err.errors)).toBe(true);
    expect((err.errors as any[]).map(nameOf)).toEqual(['RangeError', 'SyntaxError']);
  });

  it('terminates on a cause cycle without writing the message', () => {
    const { logger, raw } = capture();
    const a: any = new Error('cycle-a-plain');
    const b: any = new Error('cycle-b-plain', { cause: a });
    a.cause = b;
    logger.error({ err: a }, 'x');
    expect(raw()).not.toContain('cycle-a-plain');
    expect(raw()).not.toContain('cycle-b-plain');
  });
});
