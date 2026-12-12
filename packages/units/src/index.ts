// Public surface of the units package: a document becomes an ordered list of units, one engine request each.
//
// Cut:     splitDocument(document, { maxChars? }) reads the text through translatableBlocks (code never reaches a unit)
//          and cuts at block boundaries first, then after sentence ends, then at word boundaries, then at graphemes.
//          Units do not overlap; their texts concatenate to the block text. The hard maximum is UNIT_MAX_CHARS
//          (packages/config/src/slices/units.ts); createUnit refuses an engine text above it.
// Send:    unit.engineText is the only text for the engine. Protected spans (inline code, link targets, ...) are in it as
//          placeholders; unit.needsEngine is false when nothing but placeholders is left.
// Receive: unit.assemble(answer) puts the protected spans back exactly and the surrounding whitespace around the answer,
//          or throws placeholder_mismatch. joinUnits(units, results) builds the text of each block from its units.
export { splitDocument } from './split';
export type { SplitOptions } from './split';
export { Unit, createUnit, restoreSpans } from './unit';
export type { UnitParts } from './unit';
export { joinSource, joinUnits } from './join';
export { UnitsError, unitsMessages } from './errors';
export type { UnitsErrorCode } from './errors';
