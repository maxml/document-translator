import { detailOf } from './classify';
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

describe('what of a provider refusal travels on', () => {
  const messages = chatRequestBody({ ...base, model: 'gpt-6-luna', tools: [TOOL] }).messages;

  it('keeps none of the provider message, whatever it says', () => {
    const err = { status: 400, param: 'reasoning_effort', error: { message: REFUSAL } };
    expect(providerMessageOf(err, messages)).toBeUndefined();
  });

  it('gives a detail with exactly status, code, type and param, even when the error carries a message', () => {
    const error = Object.assign(new Error(`400 ${REFUSAL} ${SENTENCE}`), {
      status: 400, providerCode: 'bad_value', providerType: 'invalid_request_error', providerParam: 'reasoning_effort',
      providerMessage: SENTENCE, message: SENTENCE, error: { message: SENTENCE },
    });
    const detail = detailOf(error)!;
    expect(Object.keys(detail).sort()).toEqual(['code', 'param', 'status', 'type']);
    expect(JSON.stringify(detail)).not.toContain('REJECTME');
  });
});
