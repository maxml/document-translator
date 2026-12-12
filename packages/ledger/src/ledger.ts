import { LedgerError, isFenced } from './fenced';
import type { FencedTx } from './fenced';
import { requireStage } from './stages';

export interface ReserveInput {
  jobId: string;
  subjectId: string;
  turnIndex?: number;
  stage: string;
  estimatedCostMicros: number;
  capMicros: number;
  text?: string;
}

export interface SettleInput {
  jobId: string;
  subjectId: string;
  turnIndex?: number;
  stage: string;
  attempt: number;
  status: 'success' | 'error';
  errorCode?: string;
  model?: string;
  tokensIn?: number;
  tokensOut?: number;
  text?: string;
}

export interface ModelPrice {
  inputMicrosPerMillion: number;
  outputMicrosPerMillion: number;
}

const invalid = (message: string): LedgerError => new LedgerError('invalid_input', message);

function requireFenced(tx: FencedTx): void {
  if (!isFenced(tx)) throw new LedgerError('not_fenced', 'transaction was not created by the ledger fence');
}

function isCount(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

function count(name: string, value: unknown): number {
  if (!isCount(value)) throw invalid(`${name} must be a safe integer >= 0`);
  return value;
}

function requireText(name: string, value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) throw invalid(`${name} must be a non-empty string`);
  return value;
}

async function committedCost(tx: FencedTx, jobId: string): Promise<bigint> {
  const rows = (await tx.$queryRaw`
    SELECT coalesce(sum(coalesce(s.cost_micros, r.estimated_cost_micros)), 0)::text AS total
    FROM ledger_events r
    LEFT JOIN ledger_events s
      ON s.job_id = r.job_id AND s.subject_id = r.subject_id AND s.turn_index = r.turn_index
     AND s.stage = r.stage AND s.attempt = r.attempt AND s.event = 'settled'
    WHERE r.job_id = ${jobId}::uuid AND r.event = 'reserved'`) as Array<{ total: string }>;
  return BigInt(rows[0]?.total ?? '0');
}

async function nextAttempt(
  tx: FencedTx, jobId: string, subjectId: string, turnIndex: number, stage: string,
): Promise<number> {
  const rows = (await tx.$queryRaw`
    SELECT count(*)::text AS n FROM ledger_events
    WHERE job_id = ${jobId}::uuid AND subject_id = ${subjectId}::text
      AND turn_index = ${turnIndex}::int AND stage = ${stage}::text AND event = 'reserved'`) as Array<{ n: string }>;
  return Number(rows[0]?.n ?? '0') + 1;
}

export async function reserve(tx: FencedTx, input: ReserveInput): Promise<{ attempt: number }> {
  requireFenced(tx);
  requireStage(input.stage);
  const jobId = requireText('jobId', input.jobId);
  const subjectId = requireText('subjectId', input.subjectId);
  const turnIndex = count('turnIndex', input.turnIndex ?? 0);
  const estimate = count('estimatedCostMicros', input.estimatedCostMicros);
  const cap = count('capMicros', input.capMicros);
  const level = (await tx.$queryRaw`SELECT current_setting('transaction_isolation') AS level`) as Array<{ level: string }>;
  if (level[0]?.level !== 'read committed') {
    throw new LedgerError('isolation_not_supported', 'reserve needs a READ COMMITTED transaction so that the cap sees every committed reservation');
  }
  const locked = (await tx.$queryRaw`SELECT id FROM jobs WHERE id = ${jobId}::uuid FOR NO KEY UPDATE`) as unknown[];
  if (locked.length === 0) throw new LedgerError('job_not_found', `job ${jobId} does not exist`);
  const committed = await committedCost(tx, jobId);
  if (committed + BigInt(estimate) > BigInt(cap)) {
    throw new LedgerError('budget_exceeded', `committed ${committed} + estimate ${estimate} exceeds cap ${cap}`);
  }
  const attempt = await nextAttempt(tx, jobId, subjectId, turnIndex, input.stage);
  await tx.$executeRaw`
    INSERT INTO ledger_events (job_id, subject_id, turn_index, stage, attempt, event, status, error_code,
                               model, estimated_cost_micros, tokens_in, tokens_out, cost_micros)
    VALUES (${jobId}::uuid, ${subjectId}::text, ${turnIndex}::int, ${input.stage}::text, ${attempt}::int,
            'reserved', NULL, NULL, NULL, ${estimate}::bigint, 0, 0, NULL)`;
  return { attempt };
}

/** The one cost rule: used by settle and by callers that report the cost of a call. A null or undefined count is missing. */
export function priceCost(price: ModelPrice, tokensInRaw: number | null | undefined, tokensOutRaw: number | null | undefined): number | null {
  const tokensIn = tokensInRaw ?? undefined;
  const tokensOut = tokensOutRaw ?? undefined;
  const { inputMicrosPerMillion: pin, outputMicrosPerMillion: pout } = price;
  if (!isCount(pin) || !isCount(pout)) throw invalid('model price must use safe integers >= 0');
  if ((tokensIn === undefined && pin > 0) || (tokensOut === undefined && pout > 0)) return null;
  const sum = BigInt(tokensIn ?? 0) * BigInt(pin) + BigInt(tokensOut ?? 0) * BigInt(pout);
  const cost = (sum + 999999n) / 1000000n;
  if (cost > BigInt(Number.MAX_SAFE_INTEGER)) throw invalid('computed cost is too large');
  return Number(cost);
}

function settleCost(input: SettleInput, tokensIn: number | undefined, tokensOut: number | undefined, prices: Record<string, ModelPrice>): number | null {
  if (input.model === undefined) {
    return input.status === 'error' && (tokensIn ?? 0) === 0 && (tokensOut ?? 0) === 0 ? 0 : null;
  }
  const price = Object.prototype.hasOwnProperty.call(prices, input.model) ? prices[input.model] : undefined;
  return price === undefined ? null : priceCost(price, tokensIn, tokensOut);
}

export async function settle(
  tx: FencedTx, input: SettleInput, options: { prices: Record<string, ModelPrice> },
): Promise<void> {
  requireFenced(tx);
  requireStage(input.stage);
  const jobId = requireText('jobId', input.jobId);
  const subjectId = requireText('subjectId', input.subjectId);
  if (input.status !== 'success' && input.status !== 'error') throw invalid("status must be 'success' or 'error'");
  if (!Number.isSafeInteger(input.attempt) || input.attempt < 1) throw invalid('attempt must be a safe integer >= 1');
  const turnIndex = count('turnIndex', input.turnIndex ?? 0);
  const rawIn = input.tokensIn == null ? undefined : count('tokensIn', input.tokensIn);
  const rawOut = input.tokensOut == null ? undefined : count('tokensOut', input.tokensOut);
  const tokensIn = rawIn ?? 0;
  const tokensOut = rawOut ?? 0;
  if (input.model !== undefined && typeof input.model !== 'string') throw invalid('model must be a string');
  if (input.errorCode !== undefined && typeof input.errorCode !== 'string') throw invalid('errorCode must be a string');
  const reserved = (await tx.$queryRaw`
    SELECT 1 AS one FROM ledger_events
    WHERE job_id = ${jobId}::uuid AND subject_id = ${subjectId}::text AND turn_index = ${turnIndex}::int
      AND stage = ${input.stage}::text AND attempt = ${input.attempt}::int AND event = 'reserved'`) as unknown[];
  if (reserved.length === 0) throw new LedgerError('not_reserved', `no reservation for attempt ${input.attempt}`);
  const cost = settleCost(input, rawIn, rawOut, options.prices);
  await tx.$executeRaw`
    INSERT INTO ledger_events (job_id, subject_id, turn_index, stage, attempt, event, status, error_code,
                               model, estimated_cost_micros, tokens_in, tokens_out, cost_micros)
    VALUES (${jobId}::uuid, ${subjectId}::text, ${turnIndex}::int, ${input.stage}::text, ${input.attempt}::int,
            'settled', ${input.status}::text, ${input.errorCode ?? null}::text, ${input.model ?? null}::text,
            0, ${tokensIn}::bigint, ${tokensOut}::bigint, ${cost}::bigint)`;
}
