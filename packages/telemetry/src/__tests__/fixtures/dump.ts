/* eslint-disable */
// Shared by the fixtures: serialise EVERYTHING an exported span carries (name,
// attributes, events, links, status, resource, scope), so a test that searches the
// JSON text cannot miss a carrier.
export function dumpSpan(span: any) {
  const ctx = span.spanContext();
  return {
    name: span.name,
    kind: span.kind,
    traceId: ctx.traceId,
    spanId: ctx.spanId,
    parentSpanId: span.parentSpanContext?.spanId,
    attributes: { ...span.attributes },
    events: (span.events ?? []).map((e: any) => ({ name: e.name, attributes: e.attributes })),
    links: (span.links ?? []).map((l: any) => ({
      traceId: l.context?.traceId,
      spanId: l.context?.spanId,
      attributes: l.attributes,
    })),
    status: { ...span.status },
    resource: { ...(span.resource?.attributes ?? {}) },
    scope: { ...(span.instrumentationScope ?? {}) },
  };
}

export function emit(result: unknown): void {
  process.stdout.write('RESULT:' + JSON.stringify(result) + '\n');
}
