// Error codes of the formats package (packages/formats); messages are in formats.messages.json.
// Declared here once: the intake package and the file checks reuse these codes and never declare them again.
export const formatsErrors = {
  binary_in_text: { status: 422 },
  invalid_utf8: { status: 422 },
  unsupported_type: { status: 415 },
  input_too_large: { status: 413 },
  nesting_too_deep: { status: 422 },
  parse_timeout: { status: 422 },
  invalid_format_document: { status: 500 },
  protected_content_changed: { status: 422 },
};
