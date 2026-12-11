import { assertTestRuntime } from './guard';

assertTestRuntime();

// An image reference in its canonical Docker Hub spelling: docker.io/ and library/ are the same
// registry path as no prefix, a missing tag is `latest`, a digest is kept as written. Used by
// images.test.ts to compare a compose image with a kit constant whatever the compose spells.
export function normaliseImage(ref: string): string {
  const name = ref.replace(/^(?:index\.|registry-1\.)?docker\.io\//, '').replace(/^library\//, '');
  return name.includes('@') || /:[^/]+$/.test(name) ? name : `${name}:latest`;
}
