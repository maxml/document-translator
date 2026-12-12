// What the translation form offers. The API is the authority on what it admits: a file or a language pair it
// refuses comes back as a catalogue error (`unsupported_type`, `unsupported_language_pair`) and is shown as such.
// The list of formats is the set the web form lets a person pick; PDF is offered next to Markdown.

export interface AcceptedFormat {
  id: string;
  label: string;
  extensions: readonly string[];
  mimeTypes: readonly string[];
}

export const ACCEPTED_FORMATS: readonly AcceptedFormat[] = [
  // The extensions and media types the Markdown and PDF adapters of `packages/formats` recognise by name; the
  // adapters also accept a PDF by its header, which a file picker cannot filter on.
  {
    id: 'markdown',
    label: 'Markdown',
    extensions: ['.md', '.markdown', '.mdown', '.mkd'],
    mimeTypes: ['text/markdown', 'text/x-markdown'],
  },
  { id: 'pdf', label: 'PDF', extensions: ['.pdf'], mimeTypes: ['application/pdf'] },
];

/** The value of the `accept` attribute of the file input. */
export const FILE_ACCEPT = ACCEPTED_FORMATS.flatMap((format) => [...format.extensions, ...format.mimeTypes]).join(',');

export const FORMATS_HINT = `${ACCEPTED_FORMATS.map((format) => format.label).join(' or ')}, dropped here or chosen from your files`;

export interface LanguageOption {
  value: string;
  label: string;
}

export const LANGUAGES: readonly LanguageOption[] = [
  { value: 'en', label: 'English' },
  { value: 'uk', label: 'Ukrainian' },
  { value: 'de', label: 'German' },
  { value: 'fr', label: 'French' },
  { value: 'es', label: 'Spanish' },
  { value: 'it', label: 'Italian' },
  { value: 'pl', label: 'Polish' },
  { value: 'pt', label: 'Portuguese' },
  { value: 'cs', label: 'Czech' },
  { value: 'nl', label: 'Dutch' },
];

// The API does not detect the language yet (it answers a missing source with `source_language_required`), so the
// form asks for it. When detection lands, put `{ value: '', label: 'Detect the language' }` first and drop the check.
export const SOURCE_OPTIONS: readonly LanguageOption[] = [
  { value: '', label: 'Choose a language' },
  ...LANGUAGES,
];

export const TARGET_OPTIONS: readonly LanguageOption[] = [
  { value: '', label: 'Choose a language' },
  ...LANGUAGES,
];
