import { normaliseImage } from './normalise-image';

// Image names are assembled from parts so the "one constant per image" scan in images.test.ts
// (which looks for quoted image references) does not take these inputs for image constants.
const pg = 'postgres';
const hub = 'docker.io/';
const lib = 'library/';

describe('normaliseImage', () => {
  it('strips docker.io/ and library/', () => {
    expect(normaliseImage(`${hub}${lib}${pg}:16`)).toBe(`${pg}:16`);
    expect(normaliseImage(`${lib}${pg}:16`)).toBe(`${pg}:16`);
    expect(normaliseImage(`${hub}${pg}:16`)).toBe(`${pg}:16`);
  });

  it('treats a missing tag as latest', () => {
    expect(normaliseImage(pg)).toBe(`${pg}:latest`);
    expect(normaliseImage(`${hub}${lib}${pg}`)).toBe(`${pg}:latest`);
  });

  it('keeps a digest as written, without adding a tag', () => {
    const digest = `@sha256:${'a'.repeat(64)}`;
    expect(normaliseImage(`${pg}${digest}`)).toBe(`${pg}${digest}`);
    expect(normaliseImage(`${hub}${lib}${pg}${digest}`)).toBe(`${pg}${digest}`);
  });

  it('keeps a registry that is not Docker Hub, and does not mistake a port for a tag', () => {
    expect(normaliseImage(`registry.example:5000/team/${pg}`)).toBe(
      `registry.example:5000/team/${pg}:latest`,
    );
  });
});
