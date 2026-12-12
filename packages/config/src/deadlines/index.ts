import { readSlice } from '../slices/slice';
import { deadlinesSlice } from '../slices/deadlines';
import { buildDeadlines, type Deadlines } from './derive';

export {
  buildDeadlines,
  HANDLER_KINDS,
  FIXED_HANDLER_KINDS,
  UNIT_HANDLER_MARGIN_S,
} from './derive';
export type {
  Deadlines,
  HandlerKind,
  FixedHandlerKind,
} from './derive';

export {
  assertDeadlines,
  ENGINE_KILL_DELAY_S,
  listRelations,
  RELATION_IDS,
} from './assert';
export type { Relation } from './assert';

export { deadlinesSlice } from '../slices/deadlines';
export type { DeadlineBase } from '../slices/deadlines';

/** Reads base values from env (missing/empty falls back to shipped values; bad values throw) and builds deadlines. */
export function loadDeadlines(env: Record<string, string | undefined>): Deadlines {
  return buildDeadlines(readSlice(deadlinesSlice, env));
}
