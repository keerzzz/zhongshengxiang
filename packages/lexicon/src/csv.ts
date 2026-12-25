/**
 * Pure TypeScript RFC 4180 CSV parser and serializer.
 * Zero Node `fs` or third-party dependencies so `@zsx/lexicon` runs in both Browser and Node.
 */

export type CsvRow = readonly string[];
export type CsvObject = Record<string, string>;

/**
 * Parses an RFC 4180 CSV string into a 2D array of fields.
 * - Strips leading UTF-8 BOM (`\uFEFF`)
 * - Preserves commas and newlines inside double-quoted fields
 * - Unescapes doubled quotes (`""` -> `"`)
 * - Preserves explicit empty quoted rows (`""`) and handles `\r\n`, `\n`, and `\r` line endings
 */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  if (text.length === 0) {
    return [];
  }

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let fieldQuoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i);

    if (inQuotes) {
      if (ch === '"') {
        if (text.charAt(i + 1) === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0 && !fieldQuoted) {
      inQuotes = true;
      fieldQuoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
      fieldQuoted = false;
    } else if (ch === "\r") {
      if (text.charAt(i + 1) === "\n") {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      fieldQuoted = false;
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      fieldQuoted = false;
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new Error("Malformed CSV: unterminated quoted field");
  }

  if (field.length > 0 || fieldQuoted || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

/**
 * Parses an RFC 4180 CSV string with a header row into an array of keyed records.
 */
export function parseCsvObjects(input: string): CsvObject[] {
  const rows = parseCsv(input);
  if (rows.length === 0) {
    return [];
  }

  const headerRow = rows[0];
  if (!headerRow) {
    return [];
  }

  const headers = headerRow.map((h) => h.trim());
  const records: CsvObject[] = [];

  for (let r = 1; r < rows.length; r += 1) {
    const row = rows[r];
    if (!row) {
      continue;
    }
    if (row.length === 1 && headers.length > 1 && (row[0] ?? "").trim() === "") {
      continue;
    }

    const obj: CsvObject = {};
    for (let c = 0; c < headers.length; c += 1) {
      const key = headers[c];
      if (!key) {
        continue;
      }
      obj[key] = row[c] ?? "";
    }
    records.push(obj);
  }

  return records;
}

function escapeCsvCell(value: unknown): string {
  // oxlint-disable-next-line typescript/no-base-to-string -- CSV cells intentionally retain the public String(value) conversion, including arrays and objects.
  const raw = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

/**
 * Serializes headers and rows (arrays or keyed objects) into RFC 4180 CSV text.
 */
export function serializeCsv(
  headers: readonly string[],
  rows: ReadonlyArray<Record<string, unknown> | readonly unknown[]>,
): string {
  const lines: string[] = [headers.map((h) => escapeCsvCell(h)).join(",")];

  for (const row of rows) {
    if (Array.isArray(row)) {
      const cells = headers.map((_, idx) => escapeCsvCell(row[idx]));
      lines.push(cells.join(","));
    } else {
      const record = row as Record<string, unknown>;
      const cells = headers.map((h) => escapeCsvCell(record[h]));
      lines.push(cells.join(","));
    }
  }

  return `${lines.join("\n")}\n`;
}
