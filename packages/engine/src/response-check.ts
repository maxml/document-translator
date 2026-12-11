import type { AnswerRefusalReason } from './types';

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const URL_PATTERN = new RegExp('\\bhttps?' + ':\\/\\/' + '\\S+|\\bwww\\.\\S+', 'gi');
const PLACEHOLDER_PATTERN = /\{v\d+\}/gi;
const DIGIT_PATTERN = /\d+/g;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}>'"]+$/;

// Collects the comparable tokens of a text: digit runs, e-mail addresses, web addresses and
// placeholders such as {v1}. The same function is used for the source and the answer.
function extractTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const match of text.matchAll(DIGIT_PATTERN)) {
    tokens.add(match[0]);
  }
  for (const match of text.matchAll(EMAIL_PATTERN)) {
    tokens.add(match[0].toLowerCase());
  }
  for (const match of text.matchAll(URL_PATTERN)) {
    tokens.add(match[0].replace(TRAILING_PUNCTUATION, '').toLowerCase());
  }
  for (const match of text.matchAll(PLACEHOLDER_PATTERN)) {
    tokens.add(match[0].toLowerCase());
  }
  return tokens;
}

function isLanguageNameList(answer: string, languageNames: readonly string[]): boolean {
  const known = new Set(languageNames.map((name) => name.toLowerCase()));
  const items = answer
    .split(/[,;\r\n]/)
    .map((item) => item.trim().replace(/[.\s]+$/, ''))
    .filter((item) => item.length > 0);
  return items.length >= 3 && items.every((item) => known.has(item.toLowerCase()));
}

function lacksSharedTokens(source: string, answer: string): boolean {
  const sourceTokens = extractTokens(source);
  if (sourceTokens.size === 0) {
    return false;
  }
  const answerTokens = extractTokens(answer);
  for (const token of sourceTokens) {
    if (answerTokens.has(token)) {
      return false;
    }
  }
  return true;
}

// Returns undefined for an acceptable answer, or the reason it is refused.
export function checkAnswer(
  source: string,
  answer: string,
  languageNames: readonly string[],
): AnswerRefusalReason | undefined {
  if (isLanguageNameList(answer, languageNames)) {
    return 'language_name_list';
  }
  if (lacksSharedTokens(source, answer)) {
    return 'shared_tokens_missing';
  }
  return undefined;
}
