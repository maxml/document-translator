import { EngineError } from './errors';

export async function withCallDeadline<T>(
  signal: AbortSignal,
  budgetMs: number,
  run: (callSignal: AbortSignal) => Promise<T>,
): Promise<T> {
  const deadline = AbortSignal.timeout(budgetMs);
  const callSignal = AbortSignal.any([signal, deadline]);
  try {
    return await run(callSignal);
  } catch (error: unknown) {
    if (
      error instanceof EngineError &&
      error.code === 'aborted' &&
      !signal.aborted &&
      deadline.aborted
    ) {
      const timedOut = new EngineError('engine_timeout', 'The engine call exceeded its deadline');
      if (error.lostAtWork) timedOut.lostAtWork = true;
      throw timedOut;
    }
    throw error;
  }
}
