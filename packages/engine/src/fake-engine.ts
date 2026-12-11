import { MIN_DETECT_LENGTH } from './detect';
import { EngineError } from './errors';
import type { EngineErrorCode } from './errors';
import { assertSignal } from './http';
import { assertPair } from './languages';
import type { EngineAdapter, LanguageEntry, TranslateInput } from './types';

export interface FakeCall {
  method: 'translate' | 'detect' | 'languages' | 'checkPair' | 'health';
  args: unknown[];
}

export interface FakeEngineOptions {
  languages?: LanguageEntry[];
  engineVersion?: string;
  translateText?: (input: TranslateInput) => string;
}

export interface FakeEngine extends EngineAdapter {
  readonly calls: FakeCall[];
  failNext(code: EngineErrorCode, times?: number): void;
}

function copyEntry(entry: LanguageEntry): LanguageEntry {
  return { code: entry.code, name: entry.name, targets: [...entry.targets] };
}

function defaultLanguages(): LanguageEntry[] {
  return [
    { code: 'en', name: 'English', targets: ['uk', 'de'] },
    { code: 'uk', name: 'Ukrainian', targets: ['en'] },
    { code: 'de', name: 'German', targets: ['en'] },
  ];
}

function defaultTranslateText(input: TranslateInput): string {
  return `${input.target}: ${input.text}`;
}

export function createFakeEngine(options: FakeEngineOptions = {}): FakeEngine {
  const configured = (options.languages ?? defaultLanguages()).map(copyEntry);
  const engineVersion = options.engineVersion ?? 'fake-engine';
  const translateText = options.translateText ?? defaultTranslateText;
  const calls: FakeCall[] = [];
  const pending: EngineErrorCode[] = [];

  // Records the call first, then checks the signal, then applies a scripted failure.
  const begin = (method: FakeCall['method'], args: unknown[], signal: unknown): void => {
    calls.push({ method, args });
    assertSignal(signal);
    const code = pending.shift();
    if (code !== undefined) {
      throw new EngineError(code, `scripted failure: ${code}`);
    }
  };

  const engine: FakeEngine = {
    calls,
    failNext(code: EngineErrorCode, times = 1): void {
      for (let i = 0; i < times; i += 1) {
        pending.push(code);
      }
    },
    translate: async (input, signal) => {
      begin('translate', [input, signal], signal);
      assertPair(configured, input.source, input.target);
      return {
        text: translateText(input),
        engineId: 'libretranslate',
        engineVersion,
        billedChars: input.text.length,
      };
    },
    detect: async (text, signal) => {
      begin('detect', [text, signal], signal);
      const first = configured[0];
      if (first === undefined || text.length < MIN_DETECT_LENGTH) {
        return { status: 'undetermined' };
      }
      return { status: 'detected', language: first.code, confidence: 90 };
    },
    languages: async (signal) => {
      begin('languages', [signal], signal);
      return configured.map(copyEntry);
    },
    checkPair: async (pair, signal) => {
      begin('checkPair', [pair, signal], signal);
      assertPair(configured, pair.source, pair.target);
    },
    health: async (signal) => {
      begin('health', [signal], signal);
      return { status: 'up' };
    },
  };
  return engine;
}
