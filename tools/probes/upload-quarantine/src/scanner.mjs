// Stand-in for the signature scanner. It knows exactly one signature, the standard antivirus test string,
// and so it only shows how a verdict flows through the state machine. It is not a statement about what a
// real scanner finds: a real scanner matches known signatures and nothing else.
// The string is assembled from two halves so that this source file does not trip scanners itself.
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$' + 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

export const eicarBytes = () => Buffer.from(EICAR, 'latin1');

// Returns 'OK' or 'FOUND'; throws when the scanner is unavailable (a retry, never a verdict).
export function scan(buf, { down = false } = {}) {
  if (down) throw new Error('scanner unavailable');
  return buf.includes(Buffer.from(EICAR, 'latin1')) ? 'FOUND' : 'OK';
}

// Format check. Allowed: a PDF (signature in the first 1024 bytes) or UTF-8 text without NUL (Markdown).
export function formatOk(buf) {
  if (buf.subarray(0, 1024).includes('%PDF-')) return true;
  if (buf.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return true;
  } catch {
    return false;
  }
}

// Verdicts: ok | reject_format | reject_malware | retry (scanner down)
export function inspect(buf, opts) {
  if (!formatOk(buf)) return { verdict: 'reject_format', rule: 'not_pdf_not_utf8_text' };
  let r;
  try {
    r = scan(buf, opts);
  } catch {
    return { verdict: 'retry', rule: 'scanner_unavailable' };
  }
  return r === 'FOUND' ? { verdict: 'reject_malware', rule: 'signature:test-string' } : { verdict: 'ok', rule: 'signature:none' };
}
