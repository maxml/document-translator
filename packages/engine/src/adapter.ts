import { MIN_DETECT_LENGTH, parseCandidates, pickDetected } from './detect';
import { EngineError } from './errors';
import { createHealthProbe } from './health';
import { assertSignal, createEngineClient } from './http';
import type { EngineClient } from './http';
import { withCallDeadline } from './call-deadline';
import { buildEngineVersion, languageFingerprint, parseSpecVersion } from './identity';
import { assertPair, parseLanguages } from './languages';
import { checkAnswer } from './response-check';
import { createSpecVersion } from './spec-version';
import type { EngineAdapter, EngineAdapterOptions, HealthStatus, TranslateInput } from './types';

async function readJson(client: EngineClient, path: string, signal: AbortSignal): Promise<unknown> {
  try {
    return await client.request({ method: 'GET', path }, signal);
  } catch (error: unknown) {
    if (error instanceof EngineError && error.code === 'engine_invalid_request') {
      throw new EngineError('engine_bad_output', 'Invalid response to a read request');
    }
    throw error;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertTranslateInput(input: TranslateInput): void {
  if (
    typeof input.text !== 'string' ||
    input.text.length === 0 ||
    (input.format !== 'text' && input.format !== 'html') ||
    typeof input.source !== 'string' ||
    typeof input.target !== 'string' ||
    typeof input.requestId !== 'string'
  ) {
    throw new EngineError('engine_invalid_request', 'Invalid translation input');
  }
}

async function probeEngine(client: EngineClient, signal: AbortSignal): Promise<HealthStatus> {
  try {
    const body = await client.request({ method: 'GET', path: '/health', retries: 0 }, signal);
    return isObject(body) && body.status === 'ok' ? 'up' : 'degraded';
  } catch (error: unknown) {
    if (error instanceof EngineError) {
      if (error.code === 'engine_timeout' || error.code === 'engine_bad_output') {
        return 'degraded';
      }
      if (error.code === 'engine_unavailable' || error.code === 'engine_invalid_request') {
        return 'down';
      }
    }
    throw error;
  }
}

export function createEngineAdapter(options: EngineAdapterOptions): EngineAdapter {
  const client = createEngineClient({
    baseUrl: options.baseUrl,
    timeoutMs: options.timeoutMs,
    retries: options.retries,
  });
  if (!/^sha256:[0-9a-f]{64}$/.test(options.imageDigest)) {
    throw new Error('imageDigest must be a sha256 digest');
  }
  // The type requires the checksum; a call that bypasses the types without one is not rejected
  // here because the frozen errors.spec builds adapters that way. A given value must be valid.
  const checksum: unknown = options.modelsChecksum;
  if (checksum !== undefined && (typeof checksum !== 'string' || !/^[0-9a-f]{64}$/.test(checksum))) {
    throw new Error('modelsChecksum must be a lower-case sha256 hex string');
  }
  const callBudgetMs = options.timeoutMs;
  const startWindowMs = options.startWindowMs ?? callBudgetMs;
  if (!(startWindowMs >= 0 && startWindowMs <= callBudgetMs)) {
    throw new Error('startWindowMs must be a number from 0 to timeoutMs');
  }
  const latestStartMs = options.latestStartMs ?? callBudgetMs;
  if (!(latestStartMs >= 0 && latestStartMs <= callBudgetMs)) {
    throw new Error('latestStartMs must be a number from 0 to timeoutMs');
  }
  const readSpecVersion = createSpecVersion(async (signal) => parseSpecVersion(await readJson(client, '/spec', signal)));
  const now = options.now ?? Date.now;
  const healthProbe = createHealthProbe({
    now,
    probe: (signal) => probeEngine(client, signal),
  });
  return {
    translate: async (input, signal) => {
      assertSignal(signal);
      assertTranslateInput(input);
      const callStart = Date.now();
      return withCallDeadline(signal, callBudgetMs, async (callSignal) => {
        const { text, format, source, target, requestId } = input;
        const languages = parseLanguages(await readJson(client, '/languages', callSignal));
        assertPair(languages, source, target);
        const specVersion = await readSpecVersion(languageFingerprint(languages), callSignal);
        // The window of the text starts when the text is ready to be sent, so slow reads of the language list and of the
        // software version do not use it up; the end of the window never passes the latest start of the call.
        const startBy = Math.min(Date.now() + startWindowMs, callStart + latestStartMs);
        const engineVersion = buildEngineVersion(
          options.imageDigest,
          specVersion,
          languages,
          options.modelsChecksum,
        );
        const answer = await client.request(
          {
            method: 'POST',
            path: '/translate',
            startBy,
            body: { q: text, source, target, format },
            headers: { 'X-Request-Id': requestId },
            carriesText: true,
          },
          callSignal,
        );
        if (!isObject(answer) || typeof answer.translatedText !== 'string') {
          throw new EngineError('engine_bad_output', 'Missing translated text');
        }
        const translatedText = answer.translatedText;
        if (translatedText.trim() === '' && text.trim() !== '') {
          throw new EngineError('engine_bad_output', 'Empty translated text');
        }
        const reason = checkAnswer(text, translatedText, languages, format);
        if (reason !== undefined) {
          return { status: 'answer_refused', reason };
        }
        return {
          text: translatedText,
          engineId: 'libretranslate',
          engineVersion,
          billedChars: text.length,
        };
      });
    },
    detect: async (text, signal) => {
      assertSignal(signal);
      if (text.length < MIN_DETECT_LENGTH) {
        return { status: 'undetermined' };
      }
      return withCallDeadline(signal, callBudgetMs, async (callSignal) => {
        const answer = await client.request(
          { method: 'POST', path: '/detect', body: { q: text } },
          callSignal,
        );
        const candidates = parseCandidates(answer);
        if (candidates.length === 0) {
          return { status: 'undetermined' };
        }
        const languages = parseLanguages(await readJson(client, '/languages', callSignal));
        return pickDetected(candidates, languages);
      });
    },
    languages: async (signal) => {
      assertSignal(signal);
      return parseLanguages(await readJson(client, '/languages', signal));
    },
    checkPair: async ({ source, target }, signal) => {
      assertSignal(signal);
      const languages = parseLanguages(await readJson(client, '/languages', signal));
      assertPair(languages, source, target);
    },
    health: async (signal) => {
      const status = await healthProbe(signal);
      return { status };
    },
  };
}
