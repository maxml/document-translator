import type { AnswerRefusalReason, LanguageEntry } from './types';

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const URL_PATTERN = new RegExp('\\bhttps?' + ':\\/\\/' + '\\S+|\\bwww\\.\\S+', 'gi');
const PLACEHOLDER_PATTERN = /\{v\d+\}/gi;
const DIGIT_PATTERN = /\d+/g;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}>'"]+$/;
const HTML_COMMENT_PATTERN = /<!--[\s\S]*?-->/g;
const HTML_TAG_PATTERN = /<\/?[A-Za-z][^>]*>/g;

// In html mode, reduces the text to its text content: comments are removed and every tag is
// replaced by one space. Entities are not decoded. Plain text is returned unchanged.
function toTextContent(text: string, format: 'text' | 'html'): string {
  if (format !== 'html') {
    return text;
  }
  return text.replace(HTML_COMMENT_PATTERN, '').replace(HTML_TAG_PATTERN, ' ');
}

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

function displayName(names: Intl.DisplayNames, code: string): string | undefined {
  try {
    return names.of(code);
  } catch {
    return undefined;
  }
}

// Builds the lower-case set of language names: the engine name, the English name and the
// endonym of every served language.
function buildKnownNames(languages: readonly LanguageEntry[]): Set<string> {
  const known = new Set<string>();
  let english: Intl.DisplayNames | undefined;
  for (const entry of languages) {
    known.add(entry.name.toLowerCase());
    const found: (string | undefined)[] = [];
    try {
      english ??= new Intl.DisplayNames(['en'], { type: 'language' });
      found.push(displayName(english, entry.code));
    } catch {
      // The English names are unavailable for this code: skip that name.
    }
    try {
      const own = new Intl.DisplayNames([entry.code], { type: 'language' });
      found.push(displayName(own, entry.code));
    } catch {
      // The code is unknown to the runtime: skip the endonym.
    }
    for (const name of found) {
      if (name) {
        known.add(name.toLowerCase());
      }
    }
  }
  return known;
}

function isLanguageNameList(answer: string, languages: readonly LanguageEntry[]): boolean {
  const items = answer
    .split(/[,;\r\n]/)
    .map((item) => item.trim().replace(/[.\s]+$/, ''))
    .filter((item) => item.length > 0);
  if (items.length < 3) {
    return false;
  }
  const known = buildKnownNames(languages);
  const count = items.filter((item) => known.has(item.toLowerCase())).length;
  return count * 2 > items.length;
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
  languages: readonly LanguageEntry[],
  format: 'text' | 'html' = 'text',
): AnswerRefusalReason | undefined {
  const sourceText = toTextContent(source, format);
  const answerText = toTextContent(answer, format);
  if (isLanguageNameList(answerText, languages)) {
    return 'language_name_list';
  }
  if (lacksSharedTokens(sourceText, answerText)) {
    return 'shared_tokens_missing';
  }
  return undefined;
}
