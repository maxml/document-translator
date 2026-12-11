import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertTestRuntime } from './guard';

assertTestRuntime();

// The kit's images come from images.json, the ONE source of the pinned third-party images:
// the generator writes every compose `image:` from it, and images.test.ts holds every compose
// image of a tree against it. Add a new image by adding a key there. These tags live in JSON,
// so Dependabot's `docker` ecosystem does not see them: bump them by hand. Images are pinned
// by tag, not by digest.
//
// Read with fs, not `import`: globalSetup is transpiled outside ts-jest, where a JSON module
// import is not shaped the same way in every transformer.
export const PINNED_IMAGE_BY_KEY: Readonly<Record<string, string>> = JSON.parse(
  readFileSync(join(__dirname, 'images.json'), 'utf8'),
) as Record<string, string>;
export const PINNED_IMAGES: readonly string[] = Object.values(PINNED_IMAGE_BY_KEY);

function pinnedImage(key: string): string {
  const ref = PINNED_IMAGE_BY_KEY[key];
  if (ref === undefined) throw new Error(`images.json has no "${key}" image`);
  return ref;
}

export const POSTGRES_IMAGE = pinnedImage('postgres');
// A fixed full version (not `latest`, not a floating major). The management plugin is part
// of the image: the per-call vhost is created through its HTTP API.
export const RABBITMQ_IMAGE = pinnedImage('rabbitmq');
