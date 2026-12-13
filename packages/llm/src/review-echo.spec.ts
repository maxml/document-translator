import { chatRequestBody, providerMessageOf } from './openai';

// Hostile review: "Document text never reaches logs or stored notes". Each case is a provider 400 that names a
// parameter and whose message carries document text in a form the 16-character exact window does not see.
const TOOL = { name: 'propose_edit', description: 'Proposes an edit.', parameters: { type: 'object', properties: {} } };
const SYSTEM = { role: 'system' as const, content: 'You repair one machine-translated sentence.' };
const sentWith = (sentence: string) => chatRequestBody({
  prompt: '', maxOutputTokens: 800, model: 'gpt-6-luna', tools: [TOOL],
  messages: [SYSTEM, { role: 'user' as const, content: JSON.stringify({ source_sentence: sentence, machine_translation: 'x' }) }],
}).messages;
const refused = (message: string) => ({ status: 400, param: 'messages', error: { message } });

describe('a provider message that carries document text is never kept', () => {
  it('a fragment shorter than 16 characters (a name, an amount, a term)', () => {
    const sentence = 'REJECTME the price is 42 dollars today.';
    const fragment = 'the price is 42'; // 15 characters of the document
    expect(sentence).toContain(fragment);
    expect(providerMessageOf(refused(`Invalid value near '${fragment}'`), sentWith(sentence))).toBeUndefined();
  });

  it('the sentence echoed with its case changed', () => {
    const sentence = 'Alice owes Bob 42 dollars for the boat.';
    expect(providerMessageOf(refused(`Invalid value: ${sentence.toUpperCase()}`), sentWith(sentence))).toBeUndefined();
  });

  it('the sentence echoed with its whitespace collapsed', () => {
    const sentence = 'Alice  owes  Bob  42  dollars  for  the  boat.';
    expect(providerMessageOf(refused(`Invalid value: ${sentence.replace(/\s+/g, ' ')}`), sentWith(sentence))).toBeUndefined();
  });

  it('the sentence echoed as decoded text while the request carried it JSON-escaped (quotes)', () => {
    const sentence = '"Alice" "owes" "Bob" "42" "dollars" "for" "boat"';
    expect(providerMessageOf(refused(`Invalid value: ${sentence}`), sentWith(sentence))).toBeUndefined();
  });

  it('the sentence echoed JSON-escaped (\\uXXXX) while the request carried it as plain Unicode', () => {
    const sentence = 'Аліса винна Бобу сорок два долари.';
    const escaped = sentence.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
    expect(providerMessageOf(refused(`Invalid value: ${escaped}`.slice(0, 200)), sentWith(sentence))).toBeUndefined();
  });

  it('the sentence echoed in another Unicode normalization form (NFD for NFC)', () => {
    const sentence = 'Café crème brûlée façade à Genève été.';
    expect(sentence.normalize('NFD')).not.toBe(sentence);
    expect(providerMessageOf(refused(`Invalid value: ${sentence.normalize('NFD')}`), sentWith(sentence))).toBeUndefined();
  });
});
