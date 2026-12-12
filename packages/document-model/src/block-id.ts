import { createHash } from 'node:crypto';

/**
 * The id of a block: the SHA-256 (first 32 hex characters) of the block's position path and its source text,
 * each as a length-prefixed record, so the same bytes give the same ids in the same order and an edited block
 * gets a new id. `positionPath` is whatever the adapter walks to reach the block, for example `0/2/1` for the
 * second paragraph of the third list item of the first section; it must be unique per block in one document.
 */
export function deriveBlockId(positionPath: string, text: string): string {
  const hash = createHash('sha256');
  for (const part of [positionPath, text]) {
    const bytes = Buffer.from(part, 'utf8');
    hash.update(`${bytes.length}:`);
    hash.update(bytes);
  }
  return hash.digest('hex').slice(0, 32);
}
