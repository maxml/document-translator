import { chatRequestBody, providerMessageOf } from './openai';

const TOOL = { name: 'propose_edit', description: 'Proposes an edit.', parameters: { type: 'object', properties: {} } };
const SENTENCE = 'REJECTME the price is 42 dollars today.';
const base = { prompt: '', maxOutputTokens: 800, messages: [
  { role: 'system' as const, content: 'You repair one machine-translated sentence.' },
  { role: 'user' as const, content: JSON.stringify({ source_sentence: SENTENCE }) },
] };
// The wording the provider uses for this refusal (published for the previous model family, same error shape).
const REFUSAL = "Function tools with reasoning_effort are not supported for gpt-6-luna in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'.";

describe('the chat completions body', () => {
  it('asks gpt-6-luna for reasoning effort none whenever it offers function tools, and sends nothing else new', () => {
    const body = chatRequestBody({ ...base, model: 'gpt-6-luna', tools: [TOOL] });
    expect(Object.keys(body).sort()).toEqual(['max_completion_tokens', 'messages', 'model', 'reasoning_effort', 'tools']);
    expect(body.reasoning_effort).toBe('none');
    expect(body).not.toHaveProperty('reasoning');
  });

  it('leaves the effort to the model when no tools are offered', () => {
    const body = chatRequestBody({ ...base, model: 'gpt-6-luna' });
    expect(Object.keys(body).sort()).toEqual(['max_completion_tokens', 'messages', 'model']);
  });

  it('sends no effort for a model it has no rule for', () => {
    const body = chatRequestBody({ ...base, model: 'other-model', tools: [TOOL] });
    expect(body).not.toHaveProperty('reasoning_effort');
  });
});

describe('the provider message kept with a refused parameter', () => {
  const messages = chatRequestBody({ ...base, model: 'gpt-6-luna', tools: [TOOL] }).messages;
  const err = (message: string, extra: Record<string, unknown> = {}) =>
    ({ status: 400, param: 'reasoning_effort', error: { message }, ...extra });

  it('is the first line of the message, at most 200 characters', () => {
    expect(providerMessageOf(err(`${REFUSAL}\nsecond line`), messages)).toBe(REFUSAL.slice(0, 200));
    expect(providerMessageOf(err('short one'), messages)).toBe('short one');
  });

  it('is dropped when it repeats any 16 characters of what the request carried, or a short sent text whole', () => {
    expect(providerMessageOf(err(`Bad value near: ${SENTENCE.slice(5, 25)}`), messages)).toBeUndefined();
    const short = chatRequestBody({ ...base, model: 'gpt-6-luna', messages: [{ role: 'user', content: 'Hi Bob' }] }).messages;
    expect(providerMessageOf(err('Could not use Hi Bob here'), short)).toBeUndefined();
    const called = chatRequestBody({ ...base, model: 'gpt-6-luna', messages: [
      { role: 'assistant', content: null, toolCalls: [{ id: 'c1', name: 'propose_edit', arguments: '{"text":"Zebra crossing at noon"}' }] },
    ] }).messages;
    expect(providerMessageOf(err('Invalid: Zebra crossing at noon'), called)).toBeUndefined();
  });

  it('is dropped when it looks like it carries a key, when no parameter is named, or when the status is not 400', () => {
    expect(providerMessageOf(err('Incorrect API key provided: sk-proj-****abcd'), messages)).toBeUndefined();
    expect(providerMessageOf(err(REFUSAL, { param: null }), messages)).toBeUndefined();
    expect(providerMessageOf(err(REFUSAL, { status: 401 }), messages)).toBeUndefined();
  });
});
