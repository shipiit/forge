/**
 * Rows as a spreadsheet file.
 *
 * Titles, branch names and errors are written by whoever opened the pull
 * request. A cell that starts like a formula is run by the spreadsheet of
 * whoever opens the export, so such text is given a leading apostrophe.
 */
export function csv(rows: ReadonlyArray<Record<string, unknown>>, columns: readonly string[]): string {
  const cell = (value: unknown): string => {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number') return String(value);
    const text = String(value);
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [columns, ...rows.map((r) => columns.map((c) => cell(r[c])))].map((line) => `${line.join(',')}\r\n`).join('');
}
