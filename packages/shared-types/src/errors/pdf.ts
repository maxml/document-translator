// Error codes of the PDF path (the PDF adapter, the engine supervisor and the pdf-run handler); messages are in
// pdf.messages.json. A corrupt, an encrypted and a scanned file each have a code of their own.
export const pdfErrors = {
  pdf_corrupt: { status: 422 },
  pdf_encrypted: { status: 422 },
  pdf_scanned: { status: 422 },
  pdf_too_many_pages: { status: 413 },
  pdf_engine_failed: { status: 502 },
  pdf_engine_timeout: { status: 504 },
  pdf_output_invalid: { status: 502 },
  pdf_engine_unavailable: { status: 503 },
};
