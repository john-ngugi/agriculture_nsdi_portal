/**
 * Excel (.xlsx) → the same tabular model as CSV, so the coordinate/column
 * mapping, validation and attribute schema are shared.
 *
 * Workbooks often have a title block above the real header, notes sheets, or
 * several data sheets — so the user picks the sheet and the header row.
 */
import type { CsvTable } from './csv';

export type RawCell = string | number | boolean | Date | null;

export interface Workbook {
  sheets: { name: string; rows: RawCell[][] }[];
}

/** Largest workbook read in the browser (it is unzipped in memory). */
export const XLSX_MAX_BYTES = 150 * 1024 * 1024;

export async function readWorkbook(file: File): Promise<Workbook> {
  if (file.size > XLSX_MAX_BYTES) {
    throw new Error(`Workbook is larger than ${XLSX_MAX_BYTES / 1024 / 1024} MB. Save the sheet as CSV and upload that instead.`);
  }
  const { default: readXlsxFile } = await import('read-excel-file/browser');
  let sheets;
  try {
    sheets = await readXlsxFile(file);
  } catch (e) {
    throw new Error(
      `Could not read this workbook (${e instanceof Error ? e.message : 'unknown error'}). Only .xlsx is supported — re-save older .xls files as .xlsx.`,
    );
  }
  const out = sheets.map((s) => ({ name: s.sheet, rows: s.data as RawCell[][] }));
  if (!out.some((s) => s.rows.length > 1)) throw new Error('The workbook has no sheet with at least a header and one data row.');
  return { sheets: out };
}

const isEmpty = (v: RawCell) => v === null || v === undefined || (typeof v === 'string' && !v.trim());

function cellToString(v: RawCell): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    // date-only cells come back at midnight UTC
    const iso = v.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 19).replace('T', ' ');
  }
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(+v.toPrecision(15));
  return String(v).trim();
}

/** First row that looks like a header: ≥2 non-empty cells and mostly text. */
export function guessHeaderRow(rows: RawCell[][]): number {
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const cells = rows[i].filter((c) => !isEmpty(c));
    if (cells.length >= 2 && cells.filter((c) => typeof c === 'string').length / cells.length >= 0.8) return i + 1;
  }
  return 1;
}

/** Sheet to pick by default: the first with a plausible table. */
export function guessSheet(wb: Workbook): string {
  return (wb.sheets.find((s) => s.rows.filter((r) => r.filter((c) => !isEmpty(c)).length >= 2).length >= 2) ?? wb.sheets[0]).name;
}

/** Build a table from a sheet using the given 1-based header row. */
export function sheetToTable(wb: Workbook, sheetName: string, headerRow: number): CsvTable {
  const sheet = wb.sheets.find((s) => s.name === sheetName);
  if (!sheet) throw new Error(`Sheet "${sheetName}" not found.`);
  const header = sheet.rows[headerRow - 1] ?? [];
  const width = Math.max(header.length, ...sheet.rows.slice(headerRow).map((r) => r.length));

  // Name every column; blank or duplicate headers get a stable fallback
  const seen = new Map<string, number>();
  const fields: string[] = [];
  for (let c = 0; c < width; c++) {
    let name = cellToString(header[c] ?? null) || `Column ${c + 1}`;
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    if (n) name = `${name} (${n + 1})`;
    fields.push(name);
  }

  const rows: Record<string, string>[] = [];
  for (const r of sheet.rows.slice(headerRow)) {
    if (r.every(isEmpty)) continue;
    const row: Record<string, string> = {};
    fields.forEach((f, c) => (row[f] = cellToString(r[c] ?? null)));
    rows.push(row);
  }

  // Drop trailing columns that are entirely empty (common with formatted sheets)
  const used = fields.filter((f, c) => !isEmpty(header[c] ?? null) || rows.some((r) => r[f] !== ''));
  if (used.length < 2) throw new Error('This sheet needs at least two columns under the header row.');
  if (!rows.length) throw new Error('No data rows below the header row.');
  return {
    fields: used,
    rows: rows.map((r) => Object.fromEntries(used.map((f) => [f, r[f]]))),
    delimiter: '',
    truncated: false,
    sheet: sheetName,
  };
}

/** First rows of a sheet as display strings, for choosing the header row. */
export const previewRows = (wb: Workbook, sheetName: string, n = 8): string[][] =>
  (wb.sheets.find((s) => s.name === sheetName)?.rows ?? []).slice(0, n).map((r) => r.map(cellToString));
