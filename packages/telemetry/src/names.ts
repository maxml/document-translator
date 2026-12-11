import { isRegisteredRoute } from './routes';

// S8 (specs/j-v3.md): span and event NAMES are closed like attributes. Nothing a request can
// shape reaches a name.
//
// - A span name is `<HTTP METHOD> <registered route template>`, or a name registered with
//   `defineSpanNames` (a fixed name written in code or by an instrumentation: `pg.query`).
//   Anything else is exported as `operation`; a bare method or a bare route is `operation` too.
// - An event name is `exception` (what `recordException` writes) or a name registered with
//   `defineEventNames`. Anything else is exported as `event`.

export const UNREGISTERED_SPAN_NAME = 'operation';
export const UNREGISTERED_EVENT_NAME = 'event';

const MAX_NAME = 128;
const MAX_NAMES = 5000;
const spanNames = new Set<string>();
const eventNames = new Set<string>();

function register(into: Set<string>, names: Iterable<string>): void {
  for (const name of names) {
    if (typeof name !== 'string' || name.length === 0 || name.length > MAX_NAME) {
      throw new TypeError(
        `a registered name is a non-empty string of at most ${MAX_NAME} characters`,
      );
    }
    if (into.size >= MAX_NAMES) throw new RangeError('too many registered names');
    into.add(name);
  }
}

/** Register fixed span names (written in code, or by an instrumentation). */
export function defineSpanNames(names: Iterable<string>): void {
  register(spanNames, names);
}

/** Register fixed span event names (`exception` is always allowed). */
export function defineEventNames(names: Iterable<string>): void {
  register(eventNames, names);
}

const METHODS: ReadonlySet<string> = new Set([
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
  'TRACE',
  'CONNECT',
]);

/** The exported form of a span name. */
export function exportedSpanName(name: string): string {
  if (spanNames.has(name)) return name;
  const space = name.indexOf(' ');
  if (space > 0 && METHODS.has(name.slice(0, space)) && isRegisteredRoute(name.slice(space + 1))) {
    return name;
  }
  return UNREGISTERED_SPAN_NAME;
}

/** The exported form of an event name. */
export function exportedEventName(name: string): string {
  return name === 'exception' || eventNames.has(name) ? name : UNREGISTERED_EVENT_NAME;
}
