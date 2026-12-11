# @document-translator/telemetry

Tracing, metrics and the OTLP helpers for any process (the API, the worker, a future
service). The service name is a **required parameter**; redaction is enforced on the
final form of both signals. Logging lives in `@document-translator/logger`, which this
package depends on (and which holds the one sensitive-key list).

Everything is opt-in: with no `OTEL_EXPORTER_OTLP_ENDPOINT`, `startTracing` returns
`null`, the global tracer provider is untouched and metrics are a disabled no-op.

## Use

```ts
// First import of the entry point: instrumentations must patch http/fastify/nest
// before those libraries load.
import { startTracing, createAppMetrics } from '@document-translator/telemetry';

const tracing = startTracing(process.env, { serviceName: 'my-service' });
const metrics = createAppMetrics(process.env, { serviceName: 'my-service' });
```

- `@document-translator/telemetry/register` is the side-effect form: importing it calls
  `startTracing(process.env)` with the name from `SERVICE_NAME`, and exports the
  `tracingHandle` to flush on shutdown.
- `@document-translator/telemetry/nest` exports the Nest `MetricsHttpInterceptor`.
  `@nestjs/common` is an optional peer dependency, so a non-Nest service never loads it.
- `.env` loading is the app's job (the API's `instrument.ts` imports `dotenv/config`).

### Service identity

One resolver (`resolveServiceName` in the logger package) serves the logger, tracing
and metrics: the `serviceName` parameter, or `SERVICE_NAME` as the deploy plane's
explicit source. With neither, startup **throws**. There is no default name anywhere.
`startTracing` returns `null` before any name check when it would not start.

**`SERVICE_NAME` is required whenever an OTLP endpoint is set.** If
`OTEL_EXPORTER_OTLP_ENDPOINT` is set and neither the `serviceName` parameter nor
`SERVICE_NAME` supplies a name, `startTracing` throws at startup. The failure is
deliberate and is not caught by the "continue untraced" fallback: a service that
exports under no identity is a deploy error, not something to hide.

### Globals are reset at `startTracing`

`startTracing` calls `trace.disable()`, `propagation.disable()` and `context.disable()`
before it registers its own provider, context manager and W3C propagator. The OTel API
`set*` calls fail silently when a global is already registered, so an earlier
registration (a previous start in this process, or one a test left behind) would leave
the new provider unregistered while the process believed tracing was on. Clearing first
makes starting mean owning the globals. Call it once, first, at process entry; a second
call replaces the first one's registration.

### Exporters: injected ones are borrowed

Every exporter, built or injected, is wrapped in `RedactingSpanExporter`, which forwards
`export`, `forceFlush` and `shutdown` to the wrapped exporter (a rejection propagates).
An exporter you inject through `options.exporter` is **borrowed**: shutting tracing down
flushes it but does not stop it, so the caller owns its lifetime and one exporter can be
handed to successive `startTracing` calls. The exporter `startTracing` builds itself is
stopped on shutdown.

## Allow-list (what telemetry carries)

Telemetry carries only what is allow-listed. The rules J1 to J6 below are enforced at one
choke point per signal: the `RedactingSpanExporter` for spans (the only exporter
`startTracing` ever wires) and the final-line hook of the logger for log lines. The
sensitive-key scrub further down is the second wall, never the guarantee. Earlier rounds
guarded by key name or value shape and passed everything else through; each fix moved the
leak to another attribute. These rules invert that: what is not listed is dropped.

- **J1: one closed table.** Every attribute of a span, a span event, a link and the resource
  is dropped unless its key is a key of `EXPORT_ATTRIBUTES` AND its value matches that key's
  closed grammar. The table is frozen and exported from the package entry point. A grammar is
  an enum, an integer range, a registered route template, or a form with no free character;
  there is no free-text grammar. A dropped attribute is absent (not masked) and the span keeps
  the count `redacted.count`. The table is listed under "Exported keys".
- **J2: status and exception.** `status.message` is never exported: it is empty and the status
  code is kept. `exception.message` and `exception.type` are exported only when the error is an
  `AppError` subclass: the message is the class's one static text (J4) and the type is the class
  name. For any other error both are dropped.
- **J3: stacktrace from frames, AppError only.** `exception.stacktrace` (and a log line's
  `err.stack`) is written only for an `AppError` subclass, whose stack is restamped from its
  fixed text. It is rebuilt from the parsed frames (`file:line:col`, one frame grammar); the
  header `${name}: ${text}` must be the start of the stack and is cut by its length, never copied.
  Every other error, an error with a `code` included, has no stacktrace: no text rule can tell a
  message line from a frame. This functional loss is deliberate.
- **J4: AppError has one static message.** A subclass declares `static readonly message` and a
  `code`; the constructor takes no message, so an interpolating subclass is a type error. The
  text is registered when the class is defined, and a class with no registered text cannot be
  constructed. Texts with no error class are registered with `defineMessages([...] as const)`.
- **J5: logger.** `msg` is one of the registered fixed texts or `unregistered message`;
  `logger.error(err)` writes the AppError text or `error`. The fields `tokenCount` and
  `maxTokens` are a non-negative integer of up to 9 digits (numbers only), `trace_id` is 32
  lower-case hex characters, `span_id` 16, and `id` is a canonical UUID (any case) or a
  non-negative integer of up to 9 digits. A value outside its grammar is written as `[redacted]`.
- **J6: no stall.** Free text is dropped by J1 before any scan, so a 1 MB attribute costs one
  table lookup; the span export is bounded by a ratio against a small-attribute baseline run in
  the same process. The chunked scrub that earlier rounds used (a scan of every attribute,
  yielding to the event loop between chunks) is deleted: nothing scans a dropped value.
- **Names.** A span name is `<HTTP METHOD> <registered route template>` or a name registered
  with `defineSpanNames`; anything else (a bare method, a bare route included) is exported as
  `operation`. An event name is `exception` or a name registered with `defineEventNames`;
  anything else is exported as `event`. Both functions are exported from the entry point.
- **Resource.** Only `service.name`, `service.version`, `deployment.environment` and `git.sha`
  (grammars below) leave on the resource; every other resource key is dropped.
- **Routes.** `http.route` is exported only when it equals a route template that the framework
  adapter registered from its router at startup (`registerRouteTemplates`; `startTracing` does it
  for every Fastify instance, which the Nest app and the plain Fastify variant both use).
- **Bounds (T6).** Every string that is still scanned (a span name, a log line value) is cut to
  1024 chars before any scan.

### Exported keys

The keys a span, an event, a link or the resource may carry out of the process. Any other key is
dropped; a value that does not match the grammar is dropped too.

| Key                         | Grammar                                                            |
| --------------------------- | ------------------------------------------------------------------ |
| `http.request.method`       | enum: GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS, TRACE, CONNECT |
| `http.method`               | the same enum (older semantic convention)                          |
| `http.response.status_code` | integer 100 to 599                                                 |
| `http.status_code`          | the same range (older semantic convention)                         |
| `http.route`                | a route template registered by the framework adapter at startup    |
| `fastify.type`              | enum: request-handler                                              |
| `service.name`              | token matching `^[a-z][a-z0-9-]{0,62}$`                            |
| `service.version`           | three dot-separated numbers of 1 to 4 digits (1.2.3)               |
| `deployment.environment`    | enum: development, test, staging, production                       |
| `git.sha`                   | lower-case hex, 7 to 40 characters                                 |

The exception fields are judged by J2 and J3, only on an `exception` event, and are not in the
table. The user agent, headers, URL, address, query and path attributes are free text and are not
exported.

## Redaction

Nothing from the sensitive list leaves the process in a log line or an exported span.
Two choke points, one list:

| Signal  | Where                                                                  |
| ------- | ---------------------------------------------------------------------- |
| Logs    | `hooks.streamWrite` in `buildLoggerOptions` (final serialised line)    |
| Spans   | `RedactingSpanExporter`, the only exporter `startTracing` ever uses    |
| Metrics | `AppMetrics.recordHttpRequest`: closed label allow-list, query cut off |

### The key list

Whole-key members (case-insensitive, compared after removing `-` and `_`, so `apiKey`,
`api_key` and `Api-Key` are one member):

```
authorization, proxy-authorization, cookie, set-cookie, password, passwd, secret,
client_secret, token, access_token, refresh_token, id_token, api_key, apikey,
x-api-key, private_key, session, sessionid, email, phone, phone_number
```

Suffix rule, on the same normalised key and at any depth: a key that ends with `token`,
`secret`, `password`, `apikey` or `privatekey` is sensitive (`csrfToken`, `x-csrf-token`,
`dbPassword`, `clientSecret`, `stripePrivateKey`). `author`, `tokenCount`, `passwordless`
and `maxTokens` are not sensitive: none of them ends with a listed suffix.

The value under a sensitive key is replaced WHOLE by `[redacted]`, however nested (an
object, an array, a `Buffer`). It is replaced, not dropped, so the field stays visible.

For spans this list is no longer what keeps a secret out: J1 drops every attribute whose
key is not in `EXPORT_ATTRIBUTES` (`http.request.header.authorization` is not in it). The
list is the logger's second wall over the values of a log line. Span and event names are
closed too (below).

### Query-parameter masking

Every string in a log line or span (a `url`, `url.query` with no leading `?`, a
fragment, a message) has the value of each `name=value` pair masked when the name is
sensitive (`?token=x&ok=1` becomes `?token=[redacted]&ok=1`). Repeated parameters,
values with `=` padding and pairs on later lines are covered. A JSON text carried in a
string (an axios `err.config.data`) has its sensitive `"key":"value"` pairs masked
too. Metric `route` labels are cut at the first `?`.

### Limitation

Secrets embedded in free text are not detected: an email inside a message, a token in
a URL path segment. The rule is: log structured fields, never interpolate secrets into messages.

The query masking above is a bounded exception for `name=value` pairs, not a free-text
secret detector. Request bodies are never recorded, and no hook that records them
should be added.

## Trace context carriers

`injectTraceContext(carrier)` and `extractTraceContext(carrier)` work over a plain
string map holding W3C `traceparent` (and optional `tracestate`) only. They use their own
W3C propagator, never the global one, so baggage can not end up in a persisted carrier.
A missing or malformed carrier extracts to a fresh root trace.

- **AMQP** (a later task): `traceparent` (and `tracestate`) travel in the AMQP message
  headers, never in the payload. `_trace` is BullMQ-only. There is no AMQP code in the
  repo yet; these helpers are what that producer and consumer will reuse.

## Metrics

`AppMetrics.recordHttpRequest({ method, route, status_code }, seconds)` forwards exactly
those three labels; any other key (user, tenant, email, request id) is dropped. Use the
route template, not the raw URL. `createAppMetrics` and `startTracing` take the exporter
or reader as an injectable seam for tests.

## Tests

The HTTP, Fastify and redaction end-to-end specs run in a node subprocess
(`src/__tests__/support/run-fixture.ts`) because the instrumentations do not patch
libraries under jest.
