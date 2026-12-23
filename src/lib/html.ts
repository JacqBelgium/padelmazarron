// Escaping for text placed in the HTML of a mail. Use it for every value that does not come from this code.
export function escapeHtml(waarde: unknown): string {
  return String(waarde ?? '').replace(/[&<>'"]/g, (teken) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  })[teken] ?? teken)
}
