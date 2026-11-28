/** @typedef {string | number | boolean | null | undefined} CsvValue */

/** @param {string} value */
export function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** @param {CsvValue} value */
export function csvCell(value) {
  const text = value == null ? "" : String(value);
  const safeText = /^[\t\r\n ]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safeText.replaceAll('"', '""')}"`;
}

/**
 * @param {readonly string[]} headers
 * @param {readonly (readonly CsvValue[])[]} rows
 */
export function csvDocument(headers, rows) {
  return [
    headers.map(csvCell).join(","),
    ...rows.map((row) => row.map(csvCell).join(",")),
  ].join("\r\n");
}
