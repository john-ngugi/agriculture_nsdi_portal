import { NumberInput, Select, SelectItem, Table, TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow } from '@carbon/react';
import type { Workbook } from '../lib/extract/xlsx';
import { previewRows } from '../lib/extract/xlsx';
import { formatNumber } from '../lib/format';

interface Props {
  workbook: Workbook;
  sheet: string;
  headerRow: number;
  onSheet: (name: string) => void;
  onHeaderRow: (row: number) => void;
}

const MAX_PREVIEW_COLS = 8;

/** Pick the worksheet and the row that holds the column names. */
export default function SheetPicker({ workbook, sheet, headerRow, onSheet, onHeaderRow }: Props) {
  const rows = previewRows(workbook, sheet);
  const total = workbook.sheets.find((s) => s.name === sheet)?.rows.length ?? 0;
  const cols = Math.min(MAX_PREVIEW_COLS, Math.max(0, ...rows.map((r) => r.length)));

  return (
    <div className="csv-mapper">
      <div>
        <h3 className="section-title">Worksheet</h3>
        <p className="section-desc">
          Choose the sheet with your data and the row that contains the column names. Rows above it (titles, notes) are
          ignored.
        </p>
      </div>
      <div className="csv-mapper__coords" style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)' }}>
        <Select id="xlsx-sheet" labelText="Sheet" value={sheet} onChange={(e) => onSheet(e.target.value)}>
          {workbook.sheets.map((s) => (
            <SelectItem key={s.name} value={s.name} text={`${s.name} (${formatNumber(s.rows.length)} rows)`} />
          ))}
        </Select>
        <NumberInput
          id="xlsx-header"
          label="Header row"
          min={1}
          max={Math.max(1, Math.min(total, 50))}
          value={headerRow}
          onChange={(_e, { value }) => {
            const n = Number(value);
            if (Number.isInteger(n) && n >= 1) onHeaderRow(n);
          }}
        />
      </div>
      {!rows.length && <p className="table-empty">This sheet is empty. Choose another sheet.</p>}
      {rows.length > 0 && (
        <TableContainer title="First rows of the sheet" description="The highlighted row is used as the column names.">
          <Table size="xs" aria-label="Sheet preview">
            <TableHead>
              <TableRow>
                <TableHeader>Row</TableHeader>
                {Array.from({ length: cols }, (_, c) => <TableHeader key={c}>{String.fromCharCode(65 + c)}</TableHeader>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={i} className={i + 1 === headerRow ? 'sheet-preview__header' : i + 1 < headerRow ? 'sheet-preview__skipped' : undefined}
                  onClick={() => onHeaderRow(i + 1)} style={{ cursor: 'pointer' }}>
                  <TableCell className="mono">{i + 1}</TableCell>
                  {Array.from({ length: cols }, (_, c) => {
                    const v = r[c] ?? '';
                    return <TableCell key={c}>{v.length > 24 ? `${v.slice(0, 24)}…` : v}</TableCell>;
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </div>
  );
}
