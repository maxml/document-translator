/* eslint-disable @typescript-eslint/no-explicit-any */
import * as telemetry from '../../index';

// Ruling S8 (specs/j-v3.md): span and event NAMES are closed too. A span name is
// `<HTTP METHOD> <registered route template>` or a name registered with `defineSpanNames`; an event
// name is `exception` or a name registered with `defineEventNames`; anything else is exported as
// "operation" / "event". The in-process rows below build spans with these fixed names, so they
// register them first. Importing this module is the registration (a side effect), once per test
// file (jest isolates module state per file). The calls are optional-chained so a file that only
// imports this module does not fail by itself before the functions exist: the rows that REQUIRE
// them are in j-v3-names.spec.ts.

/** The span names the in-process rows use. */
export const SPAN_NAMES: readonly string[] = [
  'op',
  'linked',
  'user-span',
  'wire-span',
  'after-restart',
  's1',
  's2',
  's3',
  's4',
  's5',
  ...Array.from({ length: 250 }, (_v, i) => `j3q${i}`),
];

/** The event names the in-process rows use (besides `exception`). */
export const EVENT_NAMES: readonly string[] = ['evt', 'login'];

const api = telemetry as any;
api.defineSpanNames?.(SPAN_NAMES);
api.defineEventNames?.(EVENT_NAMES);
