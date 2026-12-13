import { runConformanceSuite } from '../../conformance';
import { registry } from '../../index';
import { adapter } from './index';
import { fixture } from './test-support';

describe('markdown adapter', () => {
  it('the Markdown adapter passes the conformance suite', () => {
    // The suite below registers its own describe blocks; this case pins that the registry serves this adapter, so the
    // suite tests the adapter users get.
    expect(registry.detect({ name: 'README.md', bytes: fixture('readme.md') })).toBe(adapter);
  });
});

runConformanceSuite(adapter, {
  own: [
    { name: 'README.md', bytes: fixture('readme.md') },
    { name: 'notes.markdown', bytes: fixture('front-matter.md') },
    { name: 'upload', mimeType: 'text/markdown; charset=utf-8', bytes: Buffer.from('# Title\n') },
    { name: 'empty.md', bytes: Buffer.alloc(0) },
  ],
  others: [
    { name: 'captions.srt', bytes: Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nHello\n') },
    { name: 'paper.pdf', mimeType: 'application/pdf', bytes: Buffer.from('%PDF-1.7\n') },
    { name: 'README', bytes: Buffer.from('# looks like markdown but has no markdown name\n') },
  ],
});
