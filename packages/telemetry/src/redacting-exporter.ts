import type { Attributes, SpanContext } from '@opentelemetry/api';
import { appErrorOfStack, stackFrames } from '@document-translator/logger';
import { exportedEventName, exportedSpanName } from './names';
import type { ExportResult } from '@opentelemetry/core';
import { resourceFromAttributes, type Resource } from '@opentelemetry/resources';
import type { ReadableSpan, SpanExporter } from '@opentelemetry/sdk-trace';
import { acceptsAttribute } from './export-attributes';
import { isRegisteredRoute } from './routes';

const TRACE_ID = /^[0-9a-f]{32}$/;
const SPAN_ID = /^[0-9a-f]{16}$/;

/**
 * U1: a NEW span context holding only a trace id, a span id and the trace flags, each checked
 * against its grammar. The caller's `tracestate` (free text, up to 32 members) is never exported,
 * and `isRemote` is dropped. A context that does not pass fails the batch closed.
 */
function cleanContext(context: SpanContext): SpanContext {
  const flags = context.traceFlags;
  if (
    !TRACE_ID.test(context.traceId) ||
    !SPAN_ID.test(context.spanId) ||
    !Number.isInteger(flags) ||
    flags < 0 ||
    flags > 255
  ) {
    throw new Error('span context outside its grammar');
  }
  return { traceId: context.traceId, spanId: context.spanId, traceFlags: flags };
}

/** The attributes of a carrier that the closed table lets through; `dropped` counts the rest. */
function allowAttributes(
  attributes: Attributes | undefined,
  dropped: { count: number },
): Attributes {
  const out: Attributes = {};
  if (!attributes) return out;
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined) continue;
    if (acceptsAttribute(key, value)) out[key] = value;
    else dropped.count += 1;
  }
  return out;
}

/**
 * J2 / J3 on a span's `exception` event, whose attributes are not in the table.
 *
 * - `exception.type` and `exception.message` are exported only when the error is an `AppError`
 *   subclass, identified by the stack text it had at construction (the exporter sees attributes,
 *   not the error): then the message is the class's one static text and the type is the class
 *   name. Any other error exports neither (a name, a code and a message are free text).
 * - `exception.stacktrace` is exported only for an `AppError` subclass: rebuilt from the parsed
 *   frames, one frame grammar; the header, `String(error)`, is cut by its length and never copied.
 */
function exceptionAttributes(
  attributes: Attributes | undefined,
  dropped: { count: number },
): Attributes {
  const out: Attributes = {};
  if (!attributes) return out;
  const stack = attributes['exception.stacktrace'];
  const app = appErrorOfStack(stack);
  // W1: frames only for an AppError subclass, whose stack is restamped from its fixed text
  // (`${name}: ${text}`). No text rule can tell a message line from a frame, so every other error,
  // an error with a code included, exports no stacktrace.
  if (app !== undefined) {
    out['exception.type'] = app.name;
    out['exception.message'] = app.text;
    const frames = stackFrames(stack, app.text, app.name);
    if (frames !== undefined) out['exception.stacktrace'] = frames;
  }
  dropped.count += Math.max(0, Object.keys(attributes).length - Object.keys(out).length);
  return out;
}

/**
 * S8: the exported span name is closed. An instrumentation names an HTTP span `METHOD /raw/target`:
 * when the span's `http.route` is a registered template the name becomes `METHOD <route>`. Then the
 * name must be `<METHOD> <registered route>` or a registered name, else it is `operation`.
 */
function spanName(name: string, attributes: Attributes): string {
  const m = /^([A-Z]{3,10}) \//.exec(name.length > 2048 ? name.slice(0, 2048) : name);
  const route = attributes['http.route'];
  const named = m !== null && isRegisteredRoute(route) ? `${m[1]} ${route}` : name;
  return exportedSpanName(named);
}

/**
 * The only span exporter ever handed to a span processor (`startTracing` wraps every exporter,
 * injected or built, in this class). It exports a COPY of each span and never mutates the SDK's
 * span, whose values stay available to in-process readers. An exporter wrapper rather than an
 * `onEnd` processor because `onEnd` receives an immutable `ReadableSpan`; the export seam is
 * where a copy can be substituted.
 *
 * The copy carries only what the closed table `EXPORT_ATTRIBUTES` lets through (J1): every
 * attribute of the span, of its events and links, and of the resource is dropped unless its key
 * is listed and its value matches the key's closed grammar. The status message is always empty
 * (J2). Free text is dropped before any scan, so a 1 MB attribute costs one table lookup and
 * the export needs no chunking (J6).
 */
export class RedactingSpanExporter implements SpanExporter {
  // One scrubbed Resource per original, so the OTLP serializer still groups spans of
  // a resource together.
  private readonly resources = new WeakMap<Resource, Resource>();

  constructor(private readonly inner: SpanExporter) {}

  export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
    // W4: fail closed PER SPAN. A span that cannot be scrubbed (a context outside its grammar) is
    // dropped alone; the rest of the batch is exported.
    const scrubbed: ReadableSpan[] = [];
    let droppedSpans = 0;
    for (const span of spans) {
      try {
        scrubbed.push(this.scrub(span));
      } catch {
        droppedSpans += 1;
      }
    }
    if (droppedSpans > 0) {
      // counted on the batch (its first span) and logged by a fixed message, never the bad value
      const first = scrubbed[0];
      if (first) {
        const attrs = first.attributes as Record<string, unknown>;
        attrs['redacted.count'] = Number(attrs['redacted.count'] ?? 0) + droppedSpans;
      }
      process.stderr.write('telemetry: span dropped, invalid span context\n');
    }
    this.inner.export(scrubbed, resultCallback);
  }

  shutdown(): Promise<void> {
    return this.inner.shutdown();
  }

  // `forceFlush` is optional on SpanExporter, but an exporter that buffers needs it:
  // a wrapper that omitted it would silently strand buffered spans on
  // `provider.forceFlush()`. Forward it; a rejection propagates (not swallowed).
  forceFlush(): Promise<void> {
    return this.inner.forceFlush?.() ?? Promise.resolve();
  }

  private scrubResource(resource: Resource): Resource {
    let copy = this.resources.get(resource);
    if (!copy) {
      copy = resourceFromAttributes(allowAttributes(resource.attributes, { count: 0 }), {
        schemaUrl: (resource as { schemaUrl?: string }).schemaUrl,
      });
      this.resources.set(resource, copy);
    }
    return copy;
  }

  private scrub(span: ReadableSpan): ReadableSpan {
    const dropped = { count: 0 };
    const attributes = allowAttributes(span.attributes, dropped);
    const links = span.links.map((link) => ({
      context: cleanContext(link.context),
      attributes: allowAttributes(link.attributes, dropped),
    }));
    const events = span.events.map((event) => ({
      ...event,
      name: exportedEventName(event.name),
      attributes:
        event.name === 'exception'
          ? exceptionAttributes(event.attributes, dropped)
          : allowAttributes(event.attributes, dropped),
    }));
    if (dropped.count > 0) attributes['redacted.count'] = dropped.count;
    const context = cleanContext(span.spanContext());
    const parent = span.parentSpanContext;
    return {
      name: spanName(span.name, span.attributes),
      kind: span.kind,
      spanContext: () => context,
      parentSpanContext: parent === undefined ? undefined : cleanContext(parent),
      startTime: span.startTime,
      endTime: span.endTime,
      // J2: the status code is kept, the message is never exported
      status: { code: span.status.code, message: '' },
      attributes,
      links,
      events,
      duration: span.duration,
      ended: span.ended,
      resource: this.scrubResource(span.resource),
      instrumentationScope: span.instrumentationScope,
      droppedAttributesCount: span.droppedAttributesCount,
      droppedEventsCount: span.droppedEventsCount,
      droppedLinksCount: span.droppedLinksCount,
    };
  }
}
