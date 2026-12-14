// T5: how an error is written to a log: `{type, name, code, stack}` and nothing else, where
// `stack` holds the call frames as `file:line:col` lines only (no header line, which carries the
// message, and no function names). `message` is added only for an allow-listed error class
// (`AppError` subclass, see app-error.ts). `cause` and `AggregateError.errors` are written
// recursively under the same rule. No other own property of the error is read: a request
// config, headers, a response body or a token on an error never reaches a line.
import { appErrorOfStack, appErrorText } from './app-error';
import { isToken } from './fields';

const MAX_CAUSE_DEPTH = 5;
const MAX_AGGREGATE = 20;
const MAX_FRAMES = 25;
const MAX_STACK_CHARS = 16_384;
const FRAME = /^[^\s()?#=@]+:\d+:\d+$/;

function safeGet(source: unknown, key: string): unknown {
  try {
    return (source as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

/** The `file:line:col` of one `at ...` stack line, or null (native, eval, anonymous). */
function frameOf(line: string): string | null {
  const text = line.trim();
  if (!text.startsWith('at ')) return null;
  let location = text.slice(3);
  if (location.endsWith(')')) {
    const open = location.lastIndexOf('(');
    if (open === -1) return null;
    location = location.slice(open + 1, -1);
  } else {
    location = location.slice(location.lastIndexOf(' ') + 1);
  }
  // a real frame names a file: its location holds a path separator (`/` or `\`), so a line of
  // free text that only has the `x:1:1` shape is not a frame
  return location.length <= 400 && /[/\\]/.test(location) && FRAME.test(location) ? location : null;
}

/**
 * Stack frames only, `file:line:col` per line; undefined when there is none.
 *
 * J3 / U2: the first characters of `error.stack` are the header, `String(error)` as it was when
 * the stack was formatted: `${name}: ${message}` (the name alone when the message is empty, the
 * message alone when the name is empty). The stack is used ONLY when it starts with exactly that
 * text (the `name` defaults to `Error`); the header is cut by its length and never scanned, so a
 * name or a message that spells `\n    at x:1:1` cannot put a frame of its own on the line. A
 * stack that does not start with it (a name or message changed after the stack was formatted)
 * is dropped, not cut. What follows the header is read through the one frame grammar.
 */
export function stackFrames(
  stack: unknown,
  message: unknown,
  name: unknown = 'Error',
): string | undefined {
  if (typeof stack !== 'string' || typeof name !== 'string') return undefined;
  // W1: the one function that produces frames gives them ONLY for the stack an AppError subclass
  // had at construction (restamped from its fixed text); no text rule can tell a message line
  // from a frame, so every other stack yields nothing.
  if (appErrorOfStack(stack) === undefined) return undefined;
  const text = typeof message === 'string' ? message : '';
  const header = name === '' ? text : text === '' ? name : `${name}: ${text}`;
  // a header longer than the stack we read cannot be cut: nothing is exported
  if (header.length >= MAX_STACK_CHARS || !stack.startsWith(header)) return undefined;
  const rest = stack.slice(header.length, MAX_STACK_CHARS);
  if (rest !== '' && !rest.startsWith('\n')) return undefined;
  const restLines = rest.split('\n');
  // V8 writes at most `Error.stackTraceLimit` frame lines after the header. More lines than that
  // mean the header was longer than `String(error)` is now (a message shortened after the stack
  // was formatted leaves its old lines in front of the frames): nothing is exported.
  if (restLines.length - 1 > Error.stackTraceLimit) return undefined;
  const frames: string[] = [];
  for (const line of restLines) {
    const frame = frameOf(line);
    if (frame !== null) frames.push(frame);
    if (frames.length >= MAX_FRAMES) break;
  }
  return frames.length > 0 ? frames.join('\n') : undefined;
}

function nameOf(error: unknown): string {
  const name = safeGet(error, 'name');
  if (isToken(name)) return name;
  const ctor = safeGet(error, 'constructor');
  const ctorName = typeof ctor === 'function' ? safeGet(ctor, 'name') : undefined;
  return isToken(ctorName) ? ctorName : 'Error';
}

function serialize(error: unknown, depth: number, seen: Set<unknown>): Record<string, unknown> {
  if (!(error instanceof Error)) return { name: 'NonError', type: 'NonError' };
  seen.add(error);
  const name = nameOf(error);
  const out: Record<string, unknown> = { type: name, name };
  const code = safeGet(error, 'code');
  if (isToken(code)) out.code = code;
  // J4: the message of an AppError is its class's static text, never the instance's `message`
  const fixed = appErrorText(error);
  if (fixed !== undefined) out.message = fixed;
  // W1: frames only for an AppError subclass (its stack is restamped from the fixed text). No text
  // rule can tell a message line from a frame, so every other error, one with a `code` included,
  // is logged without a stack.
  if (fixed !== undefined) {
    const stack = stackFrames(safeGet(error, 'stack'), fixed, safeGet(error, 'name'));
    if (stack !== undefined) out.stack = stack;
  }
  if (depth < MAX_CAUSE_DEPTH) {
    const cause = safeGet(error, 'cause');
    if (cause instanceof Error && !seen.has(cause)) out.cause = serialize(cause, depth + 1, seen);
    const errors = safeGet(error, 'errors');
    if (Array.isArray(errors)) {
      out.errors = errors
        .slice(0, MAX_AGGREGATE)
        .map((e: unknown) =>
          e instanceof Error && seen.has(e) ? null : serialize(e, depth + 1, seen),
        )
        .filter((e): e is Record<string, unknown> => e !== null);
    }
  }
  return out;
}

/**
 * The log form of an error: `{type, name, code?, message?, stack?, cause?, errors?}`. Anything
 * that is not an `Error` (a thrown string or object) is written as `NonError`, never its text.
 */
export function serializeError(error: unknown): Record<string, unknown> {
  return serialize(error, 0, new Set());
}

const MAX_WALK_DEPTH = 6;

/**
 * Replace every `Error` found in a log record (any key, any depth, arrays included) by its
 * log form. Only plain objects and arrays are walked; other instances are left to the
 * field policy of the final line.
 */
export function convertErrors(value: unknown, depth = 0, seen = new Set<unknown>()): unknown {
  if (value instanceof Error) return serializeError(value);
  if (depth >= MAX_WALK_DEPTH || typeof value !== 'object' || value === null) return value;
  if (seen.has(value)) return value;
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((v) => convertErrors(v, depth + 1, seen));
    const proto = Object.getPrototypeOf(value) as unknown;
    if (proto !== Object.prototype && proto !== null) return value;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      Object.defineProperty(out, key, {
        value: convertErrors(safeGet(value, key), depth + 1, seen),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  } finally {
    seen.delete(value);
  }
}
