// Test support only: the properties every split must have, checked on any document.
import { translatableBlocks } from '@document-translator/document-model';
import type { Document } from '@document-translator/document-model';
import { joinSource } from './join';
import type { Unit } from './unit';

export function checkSplit(document: Document, units: readonly Unit[], maxChars: number): string[] {
  const problems: string[] = [];
  const byBlock = new Map<string, Unit[]>();
  for (const unit of units) {
    if (unit.engineText.length > maxChars) problems.push(`unit ${unit.id} has ${unit.engineText.length} > ${maxChars}`);
    byBlock.set(unit.blockId, [...(byBlock.get(unit.blockId) ?? []), unit]);
    if (unit.assemble(unit.engineText) !== unit.text) problems.push(`unit ${unit.id} does not restore to its source`);
    if (document.block(unit.blockId)?.text.slice(unit.start, unit.end) !== unit.text) problems.push(`unit ${unit.id} offsets are wrong`);
  }
  const translatable = translatableBlocks(document);
  const expectedOrder = translatable.map((b) => b.id);
  if (JSON.stringify([...new Set(units.map((u) => u.blockId))]) !== JSON.stringify(expectedOrder)) problems.push('blocks are not in document order, or a block is missing');
  const joined = joinSource(units);
  for (const block of translatable) {
    const parts = byBlock.get(block.id) ?? [];
    if (parts.map((p) => p.text).join('') !== block.text) problems.push(`block ${block.id} does not concatenate`);
    if (joined.get(block.id) !== block.text) problems.push(`block ${block.id} does not join`);
    let at = 0;
    parts.forEach((p, i) => {
      if (p.start !== at || p.index !== i || p.count !== parts.length) problems.push(`block ${block.id} part ${i} is not contiguous`);
      at = p.end;
      for (const span of block.protectedSpans) {
        if (p.start > span.start && p.start < span.end) problems.push(`block ${block.id} is cut inside a protected span`);
      }
    });
    if (at !== block.text.length) problems.push(`block ${block.id} is not covered to the end`);
    if (block.timing) {
      let previous = block.timing.startMs;
      for (const p of parts) {
        if (!p.timing || p.timing.startMs !== previous || p.timing.endMs < p.timing.startMs) problems.push(`block ${block.id} timing is not divided in order`);
        previous = p.timing?.endMs ?? previous;
      }
      if (previous !== block.timing.endMs) problems.push(`block ${block.id} timing does not add up`);
    } else if (parts.some((p) => p.timing)) problems.push(`block ${block.id} got a timing it did not have`);
  }
  if (units.some((u) => document.block(u.blockId)?.kind === 'code')) problems.push('a code block reached a unit');
  return problems;
}
