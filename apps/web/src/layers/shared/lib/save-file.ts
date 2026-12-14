/** Hands a downloaded file to the browser's save flow under the given name. */
export function saveFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // The click has started the save; the URL is released a moment later so the browser can read the blob.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
