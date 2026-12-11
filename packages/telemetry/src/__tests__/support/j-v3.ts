/* eslint-disable @typescript-eslint/no-explicit-any */
import { SpanStatusCode } from '@opentelemetry/api';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
  type ReadableSpan,
} from '@opentelemetry/sdk-trace';
import { AppError } from '@document-translator/logger';
import * as telemetry from '../../index';
import './register-names';

// Shared by the lane j v3 rows (specs/j-v3.md). Everything is read from the span the
// RedactingSpanExporter exported, the only exporter wired in production.

export { SpanStatusCode };

type Tracer = ReturnType<TracerProvider['getTracer']>;

/** Build spans with `build`, export them through the RedactingSpanExporter, return the copies. */
export async function exportSpans(
  build: (tracer: Tracer) => void,
  resourceAttrs: Record<string, string> = { 'service.name': 'test-service' },
): Promise<ReadableSpan[]> {
  const inner = new InMemorySpanExporter();
  const provider = new TracerProvider({
    resource: resourceFromAttributes(resourceAttrs),
    spanProcessors: [
      new SimpleSpanProcessor({ exporter: new telemetry.RedactingSpanExporter(inner) }),
    ],
  });
  build(provider.getTracer('j-v3'));
  await provider.forceFlush();
  const spans = inner.getFinishedSpans();
  await provider.shutdown();
  return spans;
}

/**
 * The exported copy of the span named `name` (ruling S3: select by NAME, never "the first one": a
 * linked span ends, and is exported, before the span that links to it). The name is the one the
 * rows give the span, registered by ./register-names (S8). If the exporter has not registered it
 * yet (S8 not implemented) the name was replaced by "operation": the last exported span is then
 * the one meant, so the J1-J3 rows keep testing their own rule instead of failing on the name.
 */
export async function exportOne(
  build: (tracer: Tracer) => void,
  resourceAttrs?: Record<string, string>,
  name = 'op',
): Promise<ReadableSpan> {
  const spans = await exportSpans(build, resourceAttrs);
  const span = spans.find((s) => s.name === name) ?? spans[spans.length - 1];
  if (!span) throw new Error('no span exported');
  return span;
}

/** Everything a span carries out, as one string (name, status, attributes, events, links, resource). */
export const everything = (span: ReadableSpan): string =>
  JSON.stringify({
    name: span.name,
    status: span.status,
    attributes: span.attributes,
    events: span.events,
    links: span.links.map((l) => l.attributes),
    resource: span.resource.attributes,
  });

/** The keys of the closed table EXPORT_ATTRIBUTES (an object or a Map), [] when it is not exported. */
export function exportTable(): unknown {
  return (telemetry as any).EXPORT_ATTRIBUTES;
}
export function tableKeys(): string[] {
  const table = exportTable();
  if (table instanceof Map) return [...table.keys()].map(String);
  if (table && typeof table === 'object') return Object.keys(table);
  return [];
}

let counter = 0;
/** An AppError subclass with a static message, built over an `any` base (compiles before and after J4). */
export function defineAppError(className: string, text: string, code = 'J_TEST'): new () => Error {
  counter += 1;
  const Base = AppError as any;
  // The class gets its name AT DEFINITION (object-key trick), because registration happens at
  // definition (JR2) and a registry keyed by class name must see the final name, not "C".
  const name = `${className}${counter}`;
  const C = {
    [name]: class extends Base {
      static readonly message = text;
      readonly code = code;
      constructor() {
        super();
      }
    },
  }[name];
  return C as never;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ALPHABET =
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 \n\t=?&#/:@%\\"\'{}[]()_-.,;<>|~+!*';
export function randString(rng: () => number, maxLen: number): string {
  const len = Math.floor(rng() * (maxLen + 1));
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHABET[Math.floor(rng() * ALPHABET.length)];
  return s;
}

// Every leak shape of reviews r1-r3 (specs/j-v2.md "Why") and v2 review r1 (RV2-1..RV2-6, 9).
// Each carries a marker that must appear nowhere on the exported span.
export const LEAK_SHAPES: ReadonlyArray<readonly [string, string]> = [
  ['hash terminator', 'job boom password=ab#LEAK_T3_HASH retry'],
  ['colon value with hash', 'password: ab#LEAK_T3_HASHC'],
  ['JSON object after token=', 'token={"a":"LEAK_T3_EQJSON"} next'],
  ['inspect object after token=', "token={ value: 'LEAK_T3_EQOBJ' } next"],
  ['encoded nested path', 'boom GET /cb?next=%2Fcb%3Ftoken%3DLEAK_T3_FTENC failed'],
  [
    'encoded redirect',
    'fetch failed https://h.example/cb?redirect=https%3A%2F%2Fx%2Fcb%3Faccess_token%3DLEAK_T3_FTREDIR status 500',
  ],
  ['env line with userinfo', 'connect failed DATABASE_URL=postgres://app:LEAK_T3_FTUI@db:5432/app'],
  ['postgres userinfo', 'postgres://app:LEAK_T3_UIPG@db:5432/app'],
  ['redis userinfo', 'redis://:LEAK_T3_UIREDIS@cache:6379/0'],
  ['inspect quoted x-api-key', "{ 'x-api-key': 'LEAK_T3_INSPKEY' }"],
  ['inspect set-cookie array', "{ 'set-cookie': [ 'sid=LEAK_T3_INSPCOOKIE; Path=/' ] }"],
  ['bracket array param', '/login?token[]=LEAK_T3_BRARR&ok=1'],
  ['form-encoded nested name', '/login?user%5Bpassword%5D=LEAK_T3_BRENC&ok=1'],
  ['double-encoded nested query', '/cb?next=%252Fcb%253Ftoken%253DLEAK_T3_DBLENC&ok=1'],
  ['bearer header line', 'Authorization: Bearer LEAK_T3_BEARER'],
  ['cookie line', 'Cookie: theme=dark; sid=LEAK_T3_COOKIE'],
  ['env header list', 'OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer LEAK_T3_OTLP'],
  ['json escaped twice', 'boom {\\"a\\":1,\\"token\\":\\"LEAK_T3_ESC2\\"} end'],
  ['plain prose with a bare secret', 'the reset code is LEAK_T3_PROSE for this user'],
  ['v2r1 multipart field name', 'unsupported multipart field: RVJ2_STATUS_FIELD'],
  ['v2r1 reset path token', '/reset-password/RvjTwoPathSecretToken'],
  ['v2r1 forwarded host', 'for=rvj2-header-secret-host;host=rvj2-header-secret-host'],
  ['v2r1 route with query', '/cb?next=RVJ2_ROUTE_VALUE'],
  ['v2r1 code text', 'upstream rejected api key RVJ2_EXC_CODE for bob'],
  ['v2r1 frame-shaped message line', 'bad upstream reply:\n    at RVJ2_STACK_MSG:1:1'],
  ['v2r1 PAT', 'ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZaBcDeF1234 RVJ3_PAT'],
  ['v2r1 card number', '4111111111111111 RVJ3_CARD'],
];
const MARKER =
  /LEAK_T3_[A-Z0-9]+|RVJ2_[A-Z_]+|RvjTwoPathSecretToken|rvj2-header-secret-host|RVJ3_[A-Z]+/;
export const markerOf = (text: string): string => (MARKER.exec(text) ?? [''])[0] as string;
