import { runConformanceSuite } from '../../conformance';
import { adapter } from './index';
import { fixture } from './test-support';

describe('markdown adapter', () => {
  it('the Markdown adapter passes the conformance suite', () => {
    // The suite registers its own describe blocks; run it from here so a failure names the adapter.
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
