// J4 / J5 (specs/j-v3.md): the registry of FIXED texts, the one place that decides which text
// may be written as a log `msg`, as an error `message` and as a span `exception.message`.
//
// An error message is free text (it carries hosts, user names, SQL, a pasted URL). So a text is
// written only when its author registered it as a fixed literal:
//
//   - an `AppError` subclass declares ONE `static readonly message`; the text is registered
//     when the class is DEFINED, never when an instance is first built. The constructor
//     takes no argument, so an interpolating subclass is a type error, and a class whose text is
//     missing or is not a plain non-empty string cannot be constructed (and, where the class body
//     assigns the text, cannot be defined);
//   - a text with no error class (`'listening'`, `'job completed'`) is registered with
//     `defineMessages([...] as const)`.
//
// The allow-list is by class IDENTITY, never by a name a caller can set: a plain `Error` whose
// `name` is 'AppError', or a look-alike class, is not on it.
//
// How the class registers at definition. The base declares a static ACCESSOR `message`: where a
// subclass body assigns `static readonly message = '...'` (TypeScript with
// `useDefineForClassFields: false`, which the logger and telemetry packages compile with) the
// assignment runs this setter at definition. Under define semantics (the ES2022 default of the
// tooling that does not read that option) the field would shadow the accessor and the setter
// would never run, so a subclass also calls `AppError.register(this)` in a static initialisation
// block, which reads the own property. Both are idempotent. A subclass that did neither cannot be
// constructed: the constructor throws, so a class never logs an unregistered text.

const MAX_TEXT = 256;

// class -> its one static text
type ErrorClass = { readonly name: string } & (abstract new (...args: never[]) => object);
const classTexts = new Map<ErrorClass, string>();
// every registered text (classes and defineMessages)
const texts = new Set<string>();
// instance -> the static text of its class, set at construction
const instanceTexts = new WeakMap<object, string>();
// stack text -> the class an AppError instance of that stack was built from (bounded, FIFO)
const MAX_STACKS = 512;
const stacks = new Map<string, { ctor: ErrorClass; name: string }>();

function checkText(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_TEXT) {
    throw new TypeError(
      `a registered message is a non-empty string of at most ${MAX_TEXT} characters`,
    );
  }
  return value;
}

function registerClass(ctor: ErrorClass, value: unknown): void {
  if (ctor === AppError) throw new TypeError('AppError itself has no message: subclass it');
  const text = checkText(value);
  classTexts.set(ctor, text);
  texts.add(text);
}

/**
 * Base class of the errors whose message is safe to log. A subclass declares a fixed `code`
 * and ONE static message, and its constructor takes no message:
 *
 *     class DuplicateUserError extends AppError {
 *       static override readonly message = 'email already exists'; // `override`: noImplicitOverride
 *       static { AppError.register(this); }
 *       readonly code = 'DUPLICATE_USER';
 *     }
 */
export abstract class AppError extends Error {
  /** A fixed machine-readable code (a bounded token: letters, digits, `_ . : -`). */
  abstract readonly code: string;

  /** Registers the class text. Assigned by a subclass body (see the file comment). */
  static set message(value: string) {
    registerClass(this, value);
  }
  static get message(): string {
    return classTexts.get(this) ?? '';
  }

  /**
   * Register the class's own `static readonly message`. Call it from a static initialisation
   * block placed after the field; a no-op when the assignment already registered it.
   */
  static register(ctor: ErrorClass): void {
    const own = Object.getOwnPropertyDescriptor(ctor, 'message');
    if (own !== undefined && 'value' in own) registerClass(ctor, own.value);
    else if (!classTexts.has(ctor)) registerClass(ctor, undefined);
  }

  constructor() {
    const ctor = new.target;
    const text = classTexts.get(ctor);
    if (text === undefined) {
      throw new TypeError(`${ctor.name} declares no registered static message`);
    }
    super(text);
    this.name = ctor.name;
    instanceTexts.set(this, text);
    // the stack header is `String(error)`: format the stack again now that the name is set, so
    // that it starts with `${name}: ${text}` (U2: a stack is used only when it starts with that)
    Error.captureStackTrace(this, ctor as never);
    const stack: unknown = this.stack;
    if (typeof stack === 'string') {
      if (stacks.size >= MAX_STACKS) {
        const oldest = stacks.keys().next();
        if (oldest.done !== true) stacks.delete(oldest.value);
      }
      stacks.set(stack, { ctor, name: ctor.name });
    }
  }
}

// U4: an item whose type is not a string LITERAL (`string`, or a template type with a hole such as
// `no account for ${string}`) turns into `never`, so run-time text does not compile. A literal key
// makes `Record<K, 1>` require that key; `string` and template types do not, so `{}` fits them.
export type Literals<T extends readonly string[]> = {
  readonly [K in keyof T]: Record<never, never> extends Record<T[K], 1> ? never : T[K];
};

/**
 * Register texts that have no error class (a `msg` such as 'listening'). Returns the list.
 * Pass an `as const` array; each text is a non-empty string of at most 256 characters.
 */
export function defineMessages<const T extends readonly string[]>(messages: Literals<T>): T {
  const list = messages as unknown as readonly unknown[];
  // run time: an item that is not a plain string is refused (the type already refuses run-time text)
  for (const message of list) texts.add(checkText(message));
  return messages as T;
}

/** True when `error` is an instance of an `AppError` subclass (built through the base constructor). */
export function hasLoggableMessage(error: unknown): error is AppError {
  return typeof error === 'object' && error !== null && instanceTexts.has(error);
}

/** The static text of the class an `AppError` instance was built from (not its `message`). */
export function appErrorText(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null ? instanceTexts.get(error) : undefined;
}

/** True when `message` is exactly a registered fixed text (an AppError text or a defined message). */
export function isFixedMessage(message: unknown): boolean {
  return typeof message === 'string' && texts.has(message);
}

/**
 * The registered AppError class (name and static text) behind a recorded stack text, when that
 * stack is the one an `AppError` instance had at construction; `undefined` for any other error.
 * Lets a span exporter, which sees only attributes, tell an AppError from a plain `Error`.
 */
export function appErrorOfStack(stack: unknown): { name: string; text: string } | undefined {
  if (typeof stack !== 'string') return undefined;
  const entry = stacks.get(stack);
  if (entry === undefined) return undefined;
  const text = classTexts.get(entry.ctor);
  return text === undefined ? undefined : { name: entry.name, text };
}
