// The raw write of a translation into a document, behind a subpath on purpose: `@document-translator/document-model/unchecked`.
// It takes any string. The only production importer is packages/accepted-translation (attachAccepted), which hands it
// text that passed the check; a test there fails when any other production file imports this subpath.
export { attachTranslation } from './translation';
