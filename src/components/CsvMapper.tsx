import {
  Button, Checkbox, InlineNotification, Select, SelectItem, Table, TableBody, TableCell, TableContainer, TableHead,
  TableHeader, TableRow, Tag,
} from '@carbon/react';
import { ArrowsHorizontal } from '@carbon/icons-react';
import type { CsvAnalysis, CsvMapping, CsvTable } from '../lib/extract/csv';
import { inferType } from '../lib/extract/csv';
import { COMMON_CRS } from '../lib/extract/crs';
import { formatNumber } from '../lib/format';
import ExtentMap from './ExtentMap';

interface Props {
  table: CsvTable;
  mapping: CsvMapping;
  onMapping: (m: CsvMapping) => void;
  analysis?: CsvAnalysis;
  error?: string;
}

const CRS_OPTIONS = COMMON_CRS.filter((c) => c.code !== '3857');

/** Choose coordinate columns and which remaining columns are kept as attributes. */
export default function CsvMapper({ table, mapping, onMapping, analysis, error }: Props) {
  const others = table.fields.filter((f) => f !== mapping.lat && f !== mapping.lon);
  const set = (patch: Partial<CsvMapping>) => {
    const next = { ...mapping, ...patch };
    // a column used for coordinates can't also be an attribute; newly freed columns are kept by default
    const coord = [next.lat, next.lon];
    const freed = [mapping.lat, mapping.lon].filter((f) => f && !coord.includes(f));
    next.keep = [...next.keep.filter((f) => !coord.includes(f)), ...freed.filter((f) => !next.keep.includes(f))];
    onMapping(next);
  };
  const projected = mapping.epsg !== '4326' && mapping.epsg !== '4210';

  return (
    <div className="csv-mapper">
      <div>
        <h3 className="section-title">Coordinate columns</h3>
        <p className="section-desc">
          {formatNumber(table.rows.length)} rows, {table.fields.length} columns
          {table.sheet !== undefined ? ` on sheet “${table.sheet}”` : ` (delimiter “${table.delimiter === '\t' ? 'tab' : table.delimiter}”)`}.
          Choose which columns hold the point coordinates. Every other column you keep is stored as a feature attribute.
        </p>
      </div>

      <div className="csv-mapper__coords">
        <Select id="csv-lat" labelText={projected ? 'Y / Northing column' : 'Latitude column'} value={mapping.lat}
          invalid={!mapping.lat} invalidText="Choose a column." onChange={(e) => set({ lat: e.target.value })}>
          <SelectItem value="" text="Choose…" />
          {table.fields.map((f) => <SelectItem key={f} value={f} text={f} />)}
        </Select>
        <Button kind="ghost" hasIconOnly renderIcon={ArrowsHorizontal} iconDescription="Swap columns" tooltipPosition="top"
          onClick={() => set({ lat: mapping.lon, lon: mapping.lat })} disabled={!mapping.lat || !mapping.lon} />
        <Select id="csv-lon" labelText={projected ? 'X / Easting column' : 'Longitude column'} value={mapping.lon}
          invalid={!mapping.lon || mapping.lon === mapping.lat}
          invalidText={mapping.lon && mapping.lon === mapping.lat ? 'Must differ from the latitude column.' : 'Choose a column.'}
          onChange={(e) => set({ lon: e.target.value })}>
          <SelectItem value="" text="Choose…" />
          {table.fields.map((f) => <SelectItem key={f} value={f} text={f} />)}
        </Select>
        <Select id="csv-crs" labelText="Coordinate system of these columns" value={mapping.epsg}
          onChange={(e) => set({ epsg: e.target.value })}>
          {CRS_OPTIONS.map((c) => <SelectItem key={c.code} value={c.code} text={c.label} />)}
        </Select>
      </div>

      {error && <InlineNotification kind="error" lowContrast hideCloseButton title="Check the coordinate columns." subtitle={error} />}
      {analysis?.swapSuspected && (
        <InlineNotification kind="warning" lowContrast hideCloseButton title="Latitude and longitude look swapped."
          subtitle="Most latitude values are outside ±90°. Use the swap button." />
      )}

      {analysis && (
        <>
          <dl className="harvest-list">
            <div><dt>Valid points</dt><dd>{formatNumber(analysis.valid)}</dd></div>
            <div><dt>Skipped rows</dt><dd>{formatNumber(analysis.invalid)}</dd></div>
            <div><dt>Outside Kenya</dt><dd>{formatNumber(analysis.outsideKenya)}</dd></div>
            <div><dt>Attributes kept</dt><dd>{mapping.keep.length} of {others.length}</dd></div>
          </dl>
          {analysis.valid > 0 && (
            <ExtentMap extent={analysis.bbox} points={analysis.sample} fitTo="data" height={300} />
          )}
          {analysis.sample.length < analysis.valid && (
            <p className="iso-ref">Map shows a sample of {formatNumber(analysis.sample.length)} points.</p>
          )}
        </>
      )}

      <TableContainer title="Attributes" description="Untick columns you don't want to keep. Types are inferred from the values.">
        <Table size="sm" aria-label="CSV attributes">
          <TableHead>
            <TableRow>
              <TableHeader>Keep</TableHeader>
              <TableHeader>Column</TableHeader>
              <TableHeader>Type</TableHeader>
              <TableHeader>Filled</TableHeader>
              <TableHeader>Example</TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {table.fields.map((f) => {
              const role = f === mapping.lat ? 'Latitude / Y' : f === mapping.lon ? 'Longitude / X' : null;
              const attr = analysis?.attributes.find((a) => a.name === f);
              const example = table.rows.find((r) => (r[f] ?? '').trim())?.[f] ?? '';
              return (
                <TableRow key={f}>
                  <TableCell>
                    {role ? (
                      <Tag type="blue" size="sm">{role}</Tag>
                    ) : (
                      <Checkbox id={`keep-${f}`} labelText={`Keep ${f}`} hideLabel checked={mapping.keep.includes(f)}
                        onChange={(_, { checked }) =>
                          onMapping({ ...mapping, keep: checked ? [...mapping.keep, f] : mapping.keep.filter((k) => k !== f) })} />
                    )}
                  </TableCell>
                  <TableCell className="mono">{f}</TableCell>
                  <TableCell>{attr?.type ?? (role ? 'coordinate' : inferType(table.rows.slice(0, 500).map((r) => r[f] ?? '')))}</TableCell>
                  <TableCell>{attr ? `${Math.round(attr.filled * 100)}%` : '—'}</TableCell>
                  <TableCell>{example.length > 40 ? `${example.slice(0, 40)}…` : example}</TableCell>
                </TableRow>
              );
            })}
            {!table.fields.length && (
              <TableRow><TableCell colSpan={5} className="table-empty">No columns found. Check that the file has a header row.</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
    </div>
  );
}
