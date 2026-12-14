interface Usage { inputTokens: number; outputTokens: number }
interface CompleteRequest { model: string; prompt: string; maxOutputTokens: number; messages?: unknown[]; tools?: unknown[] }
interface CompleteOptions { signal: AbortSignal; timeoutMs: number }
type Result =
  | { kind: 'completed'; text: string; usage: Usage; toolCalls?: Array<{ id: string; name: string; arguments: string }> }
  | { kind: 'refused'; usage?: Usage };
interface RequestRecord {
  request: CompleteRequest;
  receivedAt: number;
  signal: AbortSignal;
  signalAborted: () => boolean;
}
export type FakeStep =
  | { kind: 'success'; text?: string; usage?: Usage; toolCalls?: Array<{ id: string; name: string; arguments: string }> }
  | { kind: 'http'; status: number; code?: string; type?: string; param?: string }
  | { kind: 'drop' }
  | { kind: 'hang' }
  | { kind: 'refusal'; usage?: Usage }
  | { kind: 'delay'; ms: number; then: FakeStep };
interface FakeProvider {
  complete(request: CompleteRequest, options: CompleteOptions): Promise<Result>;
  requests: RequestRecord[];
  onRequest?: ((n: number) => void) | undefined;
}

function abortError(): Error {
  return Object.assign(new Error('aborted'), { name: 'AbortError' });
}

function hang(signal: AbortSignal): Promise<Result> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((_, reject) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort);
      reject(abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function delay(ms: number, then: FakeStep, signal: AbortSignal): Promise<Result> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      play(then, signal).then(resolve, reject);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function play(step: FakeStep, signal: AbortSignal): Promise<Result> {
  switch (step.kind) {
    case 'success':
      return Promise.resolve({
        kind: 'completed' as const,
        text: step.text ?? 'ok',
        usage: step.usage ?? { inputTokens: 1, outputTokens: 1 },
        ...(step.toolCalls === undefined ? {} : { toolCalls: step.toolCalls }),
      });
    case 'http':
      return Promise.reject(Object.assign(new Error(`fake http ${step.status}`), {
        status: step.status,
        ...(step.code === undefined ? {} : { providerCode: step.code }),
        ...(step.type === undefined ? {} : { providerType: step.type }),
        ...(step.param === undefined ? {} : { providerParam: step.param }),
      }));
    case 'drop':
      return Promise.reject(Object.assign(new Error('fake connection reset'), { code: 'ECONNRESET' }));
    case 'hang':
      return hang(signal);
    case 'refusal':
      return Promise.resolve(step.usage === undefined
        ? { kind: 'refused' as const }
        : { kind: 'refused' as const, usage: step.usage });
    case 'delay':
      return delay(step.ms, step.then, signal);
  }
  throw new Error('fake provider: invalid step');
}

export function createFakeProvider(script: FakeStep[]): FakeProvider {
  const requests: RequestRecord[] = [];
  let position = 0;
  const provider: FakeProvider = {
    requests,
    onRequest: undefined,
    complete(request, options) {
      requests.push({
        request,
        receivedAt: Date.now(),
        signal: options.signal,
        signalAborted: () => options.signal.aborted,
      });
      provider.onRequest?.(requests.length);
      const step = script[position++];
      if (step === undefined) {
        throw new Error(`fake provider: no scripted step for request ${requests.length}`);
      }
      return play(step, options.signal);
    },
  };
  return provider;
}
