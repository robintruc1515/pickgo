/**
 * Formula-injection-safe CSV cell serializer for Microsoft Excel.
 * - Prefixes leading `=`, `+`, `-`, `@`, `\t`, `\r` with a single quote (`'`)
 *   to prevent spreadsheet formula injection.
 * - Escapes quotes as `""` and quotes cells containing `,`, `"`, `\n`, or `\r`.
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = typeof value === 'number' ? String(value) : String(value);

  // Neutralize formula injection (skip plain finite negative numbers like -5)
  const isPlainNumber = typeof value === 'number' && Number.isFinite(value);
  if (!isPlainNumber) {
    const trimmedStart = str.replace(/^[ ]+/, '');
    if (trimmedStart.length > 0 && /^[=+\-@\t\r]/.test(trimmedStart)) {
      str = `'${str}`;
    }
  }

  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Builds a UTF-8 BOM (`\uFEFF`) CSV string with CRLF line endings so Microsoft
 * Excel displays Vietnamese diacritics cleanly without garbled encoding.
 */
export function buildUtf8BomCsv(
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
): string {
  const headerLine = headers.map((h) => sanitizeCsvCell(h)).join(',');
  const dataLines = rows.map((row) => row.map((cell) => sanitizeCsvCell(cell)).join(','));
  return `\uFEFF${[headerLine, ...dataLines].join('\r\n')}`;
}
