import { ExportResultCode } from '@opentelemetry/core';
import type { ReadableSpan, SpanExporter } from '@opentelemetry/sdk-trace';
import { RedactingSpanExporter } from '../index';

// j-fix1 Step A: the wrapper must forward forceFlush to the wrapped exporter, so a
// provider.forceFlush() reaches an exporter that buffers (SpanExporter.forceFlush
// is optional; a wrapper that omits it silently strands buffered spans).

class RecordingExporter implements SpanExporter {
  flushes = 0;
  shutdowns = 0;
  export(_spans: ReadableSpan[], cb: (r: { code: ExportResultCode }) => void): void {
    cb({ code: ExportResultCode.SUCCESS });
  }
  forceFlush(): Promise<void> {
    this.flushes += 1;
    return Promise.resolve();
  }
  shutdown(): Promise<void> {
    this.shutdowns += 1;
    return Promise.resolve();
  }
}

describe('RedactingSpanExporter flush forwarding', () => {
  it('forceFlush() calls the wrapped exporter forceFlush exactly once', async () => {
    const inner = new RecordingExporter();
    const wrapper = new RedactingSpanExporter(inner);
    expect(typeof wrapper.forceFlush).toBe('function');
    await wrapper.forceFlush?.();
    expect(inner.flushes).toBe(1);
    expect(inner.shutdowns).toBe(0);
  });

  it('forceFlush() rejects when the wrapped exporter flush rejects (no swallowed failure)', async () => {
    const inner = new RecordingExporter();
    inner.forceFlush = () => Promise.reject(new Error('flush boom'));
    const wrapper = new RedactingSpanExporter(inner);
    await expect(wrapper.forceFlush?.() ?? Promise.resolve()).rejects.toThrow('flush boom');
  });
});
