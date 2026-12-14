// Builds a Content-Disposition value from a stored name: no path part, no control or quote characters,
// an ASCII fallback plus the RFC 6266 UTF-8 form for the real name.
export function contentDisposition(storedName: string): string {
  const base = storedName.split(/[\\/]/).pop() ?? '';
  const cleaned = Array.from(base)
    .filter((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      return cp >= 0x20 && cp !== 0x7f && cp !== 0x22 && cp !== 0x25 && cp !== 0x3b;
    })
    .join('')
    .replace(/^\.+/, '')
    .trim();
  const name = cleaned.length === 0 ? 'translation' : cleaned.slice(0, 200);
  const ascii = Array.from(name)
    .map((ch) => ((ch.codePointAt(0) ?? 0) < 0x7f ? ch : '_'))
    .join('');
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
