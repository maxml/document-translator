import { isRegisteredRoute } from './routes';

// J1 (specs/j-v3.md): the ONE closed table of the attributes a span, a span event, a link or the
// resource may carry out of the process. An attribute whose key is not a key of this table is
// DROPPED; an attribute whose value does not match its key's grammar is DROPPED. There is no
// free-text grammar: every grammar below is an enum, an integer in a range, a registered route
// template, a canonical form with no free character (semver, hex), or the service-name token.
// What is dropped is absent, not masked, and the span carries the count (`redacted.count`).
//
// Adding a key means adding a grammar that no secret can satisfy, and a row to the "Exported
// keys" tables of the ADR and of the README (the docs test compares them with this table).

/** One row: the closed grammar in words (the docs table) and its check. */
export interface AttributeGrammar {
  readonly grammar: string;
  readonly test: (value: unknown) => boolean;
}

const HTTP_METHODS: ReadonlySet<string> = new Set([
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
const ENVIRONMENTS: ReadonlySet<string> = new Set(['development', 'test', 'staging', 'production']);

const method: AttributeGrammar = {
  grammar: 'enum: GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS, TRACE, CONNECT',
  test: (v) => typeof v === 'string' && HTTP_METHODS.has(v),
};
const status: AttributeGrammar = {
  grammar: 'integer 100 to 599',
  test: (v) => typeof v === 'number' && Number.isInteger(v) && v >= 100 && v <= 599,
};

/** The service-name grammar: `^[a-z][a-z0-9-]{0,62}$`. */
export const SERVICE_NAME_GRAMMAR = /^[a-z][a-z0-9-]{0,62}$/;

const SEMVER = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const GIT_SHA = /^[0-9a-f]{7,40}$/;

/**
 * Attribute key -> value grammar. Frozen; exported from the package entry point. The exception
 * fields (`exception.type`, `exception.message`, `exception.stacktrace`) are not here: they are
 * judged by their own rules (J2, J3) and only on an `exception` event.
 */
export const EXPORT_ATTRIBUTES: Readonly<Record<string, AttributeGrammar>> = Object.freeze({
  'http.request.method': method,
  'http.method': method,
  'http.response.status_code': status,
  'http.status_code': status,
  'http.route': {
    grammar: 'a route template registered by the framework adapter from its router at startup',
    test: isRegisteredRoute,
  },
  'fastify.type': {
    grammar: 'enum: request-handler (the Fastify instrumentation span kind)',
    test: (v) => v === 'request-handler',
  },
  'service.name': {
    grammar: 'token matching ^[a-z][a-z0-9-]{0,62}$',
    test: (v) => typeof v === 'string' && SERVICE_NAME_GRAMMAR.test(v),
  },
  'service.version': {
    grammar: 'three dot-separated numbers of 1 to 4 digits (1.2.3)',
    test: (v) => typeof v === 'string' && SEMVER.test(v),
  },
  'deployment.environment': {
    grammar: 'enum: development, test, staging, production',
    test: (v) => typeof v === 'string' && ENVIRONMENTS.has(v),
  },
  'git.sha': {
    grammar: 'lower-case hex, 7 to 40 characters',
    test: (v) => typeof v === 'string' && GIT_SHA.test(v),
  },
});

/** True when `value` is a member of a table key's grammar. An unlisted key is never accepted. */
export function acceptsAttribute(key: string, value: unknown): boolean {
  if (!Object.hasOwn(EXPORT_ATTRIBUTES, key)) return false;
  return (EXPORT_ATTRIBUTES[key] as AttributeGrammar).test(value);
}
