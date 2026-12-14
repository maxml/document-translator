// The worker's log line is built in one place, `formatLogLine` of the translate package (the translation stages write
// lines too, so the runtime and the stages share one envelope). The worker's runtime uses it from here.
export { formatLogLine } from '@document-translator/translate';
