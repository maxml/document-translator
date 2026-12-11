import {
  ROOT_CONTEXT,
  context,
  defaultTextMapGetter,
  defaultTextMapSetter,
  type Context,
} from '@opentelemetry/api';
import { W3CTraceContextPropagator } from '@opentelemetry/core';

// Trace-context carrier helpers over a plain string map: W3C `traceparent` and
// optional `tracestate`, nothing else. They use THEIR OWN W3C propagator, never the
// global one, so a consumer that installs a baggage propagator cannot make user
// baggage (an email, say) land in a carrier that is persisted (a BullMQ job's
// `_trace` key lives in Redis and is shown by Bull Board) or sent in AMQP headers.
//
// Contracts (see README):
//   BullMQ  : the one enqueue wrapper sets the reserved job-data key `_trace` to the
//             carrier map; the worker extracts it and strips it before validation.
//   AMQP    : `traceparent` (+`tracestate`) travel in the message HEADERS, never in
//             the payload (the AMQP producer/consumer is a later task).
const propagator = new W3CTraceContextPropagator();

/**
 * Write the active span's trace context into `carrier`. Writes nothing when no
 * valid span is active (tracing off, or called outside a span).
 */
export function injectTraceContext(carrier: Record<string, string>): void {
  propagator.inject(context.active(), carrier, defaultTextMapSetter);
}

/**
 * The context carried by `carrier`, rooted at an empty context: a missing or
 * malformed `traceparent` yields a context with no parent, so the consumer starts a
 * fresh trace instead of failing.
 */
export function extractTraceContext(carrier: Record<string, string>): Context {
  return propagator.extract(ROOT_CONTEXT, carrier, defaultTextMapGetter);
}
