import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Button, Checkbox, CodeSnippet, FileUploaderDropContainer, FileUploaderItem, FilterableMultiSelect, InlineLoading,
  InlineNotification, NumberInput, ProgressIndicator, ProgressStep, Select, SelectItem, TextArea, TextInput,
} from '@carbon/react';
import { ArrowLeft, ArrowRight, Checkmark } from '@carbon/icons-react';
import {
  LICENCES, MAINTENANCE_CODES, PROGRESS_CODES, ROLE_CODES, SUPPORTED_FORMATS,
  TOPIC_CATEGORIES, type BoundingBox, type DatasetMetadata, type DatasetRecord,
  type LicenceId, type MaintenanceFrequencyCode, type ProgressCode, type RoleCode,
  type SpatialRepresentationType, type TopicCategoryCode,
} from '../types/iso19115';
import { ACCEPTED_EXTENSIONS, detectFormat, extractMetadata, validateSelection, type ExtractResult } from '../lib/extract';
import { analyseCsv, csvExtractResult, guessMapping, keptColumnsFile, parseCsv, type CsvMapping, type CsvTable } from '../lib/extract/csv';
import CsvMapper from '../components/CsvMapper';
import SheetPicker from '../components/SheetPicker';
import { guessHeaderRow, guessSheet, readWorkbook, sheetToTable, type Workbook } from '../lib/extract/xlsx';
import { COMMON_CRS } from '../lib/extract/crs';
import { countiesInExtent, nearestCounty } from '../lib/coverage';
import { formatBytes, formatNumber, uuid } from '../lib/format';
import { toIso19139 } from '../lib/iso19139';
import { datasetRepository } from '../db/repository';
import { useAuth } from '../auth';
import { hasRole } from '../types/auth';
import ExtentMap from '../components/ExtentMap';
import ServiceEndpoints from '../components/ServiceEndpoints';
import { DATA_TYPE_LABEL, PROTOCOLS_FOR, SERVICES, type DataType } from '../lib/services';

const STEPS = [
  { label: 'Data file', desc: 'Ingest: GPKG, GeoTIFF, SHP, GeoJSON' },
  { label: 'Identification', desc: 'MD_DataIdentification' },
  { label: 'Extent & CRS', desc: 'EX_Extent, MD_ReferenceSystem' },
  { label: 'Constraints & quality', desc: 'MD_Constraints, LI_Lineage' },
  { label: 'Contacts', desc: 'CI_ResponsibleParty' },
  { label: 'Review & submit', desc: 'APIs + ISO 19139 preview' },
];

interface FormState {
  title: string; alternateTitle: string; abstract: string; purpose: string;
  topics: TopicCategoryCode[]; keywords: string; creationDate: string;
  status: ProgressCode; maintenance: MaintenanceFrequencyCode;
  west: string; east: string; south: string; north: string; place: string;
  tBegin: string; tEnd: string; epsg: string; repType: SpatialRepresentationType;
  resolution: string; scale: string;
  useLimitation: string; license: LicenceId; publicData: boolean; lineage: string;
  pocOrg: string; pocName: string; pocPosition: string; pocEmail: string; pocPhone: string; pocRole: RoleCode;
  mdSame: boolean; mdOrg: string; mdName: string; mdEmail: string;
}

const today = new Date().toISOString().slice(0, 10);
const INITIAL: FormState = {
  title: '', alternateTitle: '', abstract: '', purpose: '', topics: [], keywords: '', creationDate: today,
  status: 'completed', maintenance: 'asNeeded',
  west: '', east: '', south: '', north: '', place: '', tBegin: '', tEnd: '', epsg: '4326', repType: 'vector',
  resolution: '', scale: '',
  useLimitation: 'For planning and research purposes. Not for legal boundary determination.',
  license: 'CC BY 4.0', publicData: false, lineage: '',
  pocOrg: '', pocName: '', pocPosition: '', pocEmail: '', pocPhone: '', pocRole: 'custodian',
  mdSame: true, mdOrg: '', mdName: '', mdEmail: '',
};

const servedAs = (t: DataType) => `${DATA_TYPE_LABEL[t]} → ${PROTOCOLS_FOR[t].map((p) => SERVICES[p].short).join(', ')}`;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validate(step: number, f: FormState, files: File[]): Record<string, string> {
  const e: Record<string, string> = {};
  if (step === 0) {
    const msg = validateSelection(files);
    if (msg) e.files = msg;
  }
  if (step === 1) {
    if (f.title.trim().length < 5) e.title = 'Title is mandatory (min. 5 characters).';
    if (f.abstract.trim().length < 20) e.abstract = 'Abstract is mandatory (min. 20 characters).';
    if (!f.topics.length) e.topics = 'Select at least one ISO topic category.';
    if (!f.creationDate) e.creationDate = 'A reference date is mandatory.';
  }
  if (step === 2) {
    const [w, ea, s, n] = [f.west, f.east, f.south, f.north].map(Number);
    if ([f.west, f.east, f.south, f.north].some((v) => v === '' || isNaN(Number(v)))) e.bbox = 'All four bounding coordinates are required.';
    else if (w < -180 || ea > 180 || s < -90 || n > 90) e.bbox = 'Coordinates must be WGS 84 decimal degrees.';
    else if (w >= ea || s >= n) e.bbox = 'West must be less than East and South less than North.';
    if (!f.epsg.trim() || !/^\d{4,6}$/.test(f.epsg.trim())) e.epsg = 'Enter a numeric EPSG code.';
    if (f.tBegin && f.tEnd && f.tBegin > f.tEnd) e.tEnd = 'End must be on or after begin.';
  }
  if (step === 3) {
    if (f.lineage.trim().length < 10) e.lineage = 'A lineage statement is mandatory for Agric CoP datasets.';
    if (!f.publicData) e.publicData = 'Agric CoP accepts public data only.';
    if (!f.useLimitation.trim()) e.useLimitation = 'Use limitation is required.';
  }
  if (step === 4) {
    if (!f.pocOrg.trim()) e.pocOrg = 'Organisation name is mandatory.';
    if (!EMAIL.test(f.pocEmail)) e.pocEmail = 'Enter a valid email address.';
    if (!f.mdSame) {
      if (!f.mdOrg.trim()) e.mdOrg = 'Organisation name is mandatory.';
      if (!EMAIL.test(f.mdEmail)) e.mdEmail = 'Enter a valid email address.';
    }
  }
  return e;
}

function buildRecord(
  f: FormState, x: ExtractResult, publication: DatasetRecord['publication'], ownerId?: string,
  attributes?: { name: string; type: string }[],
): DatasetRecord {
  const id = uuid();
  const now = new Date().toISOString();
  const poc = {
    organisationName: f.pocOrg.trim(), individualName: f.pocName.trim() || undefined,
    positionName: f.pocPosition.trim() || undefined, email: f.pocEmail.trim(), phone: f.pocPhone.trim() || undefined,
    role: f.pocRole,
  };
  const fmt = SUPPORTED_FORMATS[x.format];
  const metadata: DatasetMetadata = {
    fileIdentifier: id, language: 'eng', characterSet: 'utf8', hierarchyLevel: 'dataset',
    contact: f.mdSame
      ? { ...poc, role: 'pointOfContact' }
      : { organisationName: f.mdOrg.trim(), individualName: f.mdName.trim() || undefined, email: f.mdEmail.trim(), role: 'pointOfContact' },
    dateStamp: now, metadataStandardName: 'ISO 19115:2003/19139', metadataStandardVersion: '1.0',
    title: f.title.trim(), alternateTitle: f.alternateTitle.trim() || undefined,
    dates: [{ date: f.creationDate, dateType: 'creation' }],
    abstract: f.abstract.trim(), purpose: f.purpose.trim() || undefined, status: f.status, pointOfContact: poc,
    keywords: f.keywords.split(',').map((k) => k.trim()).filter(Boolean),
    topicCategory: f.topics, spatialRepresentationType: f.repType,
    spatialResolutionMetres: f.resolution ? Number(f.resolution) : undefined,
    equivalentScale: f.scale ? Number(f.scale) : undefined,
    resourceLanguage: 'eng', maintenanceFrequency: f.maintenance,
    geographicExtent: {
      westBoundLongitude: Number(f.west), eastBoundLongitude: Number(f.east),
      southBoundLatitude: Number(f.south), northBoundLatitude: Number(f.north),
    },
    geographicDescription: f.place.trim() || undefined,
    temporalExtent: f.tBegin && f.tEnd ? { begin: f.tBegin, end: f.tEnd } : undefined,
    referenceSystem: { code: f.epsg.trim(), codeSpace: 'EPSG' },
    useLimitation: f.useLimitation.trim(), accessConstraints: 'license', otherConstraints: f.license,
    classification: 'unclassified',
    distributionFormat: { name: fmt.name, version: fmt.version }, transferSize: x.size,
    lineage: f.lineage.trim(),
  };
  return {
    id, metadata, format: x.format, fileName: x.fileName, technical: x.technical, publication,
    uploadedBy: poc.individualName ?? poc.organisationName, ownerId, attributes, uploadedAt: now,
  };
}

export default function Upload() {
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [files, setFiles] = useState<File[]>([]);
  const [extracted, setExtracted] = useState<ExtractResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [fileError, setFileError] = useState<string>();
  const { user } = useAuth();
  // Pre-fill the point of contact from the signed-in user's profile
  const initial: FormState = {
    ...INITIAL,
    pocOrg: user?.organisation ?? '', pocName: user?.name ?? '', pocPosition: user?.position ?? '',
    pocEmail: user?.email ?? '', pocPhone: user?.phone ?? '',
  };
  const [form, setForm] = useState<FormState>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<DatasetRecord | null>(null);
  const [submitError, setSubmitError] = useState<string>();
  const [csv, setCsv] = useState<{ table: CsvTable; mapping: CsvMapping } | null>(null);
  /** Excel only: the workbook plus the chosen sheet / header row */
  const [wb, setWb] = useState<{ workbook: Workbook; sheet: string; headerRow: number; error?: string } | null>(null);

  const csvAnalysis = useMemo(() => {
    if (!csv || !csv.mapping.lat || !csv.mapping.lon || csv.mapping.lat === csv.mapping.lon) return undefined;
    return analyseCsv(csv.table, csv.mapping);
  }, [csv]);
  const csvError = wb?.error ?? (!csv
    ? undefined
    : !csv.mapping.lat || !csv.mapping.lon
      ? 'Choose the latitude and longitude columns.'
      : csv.mapping.lat === csv.mapping.lon
        ? 'Latitude and longitude must be different columns.'
        : csvAnalysis && !csvAnalysis.valid
          ? 'No row has valid coordinates with this selection. Check the columns and the coordinate system.'
          : undefined);

  /** Start the column mapping from a table, guessing the coordinate columns. */
  function startMapping(table: CsvTable) {
    const g = guessMapping(table.fields);
    const lat = g.lat ?? '';
    const lon = g.lon ?? '';
    setCsv({ table, mapping: { lat, lon, epsg: g.epsg ?? '4326', keep: table.fields.filter((f) => f !== lat && f !== lon) } });
  }

  /** (Re)build the table from a worksheet; on failure keep the picker so the user can fix the choice. */
  function loadSheet(workbook: Workbook, sheet: string, headerRow: number) {
    try {
      startMapping(sheetToTable(workbook, sheet, headerRow));
      setWb({ workbook, sheet, headerRow });
    } catch (err) {
      setCsv(null);
      setExtracted(null);
      setWb({ workbook, sheet, headerRow, error: err instanceof Error ? err.message : 'Could not read this sheet.' });
    }
  }

  // Re-harvest whenever the CSV column mapping changes
  useEffect(() => {
    if (!csv || !files[0]) return;
    if (csvAnalysis?.valid) applyExtract(csvExtractResult(files[0], csv.table, csv.mapping, csvAnalysis), true);
    else setExtracted(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [csvAnalysis]);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    const errKey = ['west', 'east', 'south', 'north'].includes(k) ? 'bbox' : k;
    setErrors((e) => {
      if (!(errKey in e)) return e;
      const { [errKey]: _removed, ...rest } = e;
      return rest;
    });
  };
  const field = (k: keyof FormState) => ({
    id: `f-${k}`,
    value: form[k] as string,
    invalid: !!errors[k],
    invalidText: errors[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => set(k, e.target.value as never),
  });

  const previewBox: BoundingBox | undefined = useMemo(() => {
    const v = [form.west, form.south, form.east, form.north].map(Number);
    if ([form.west, form.south, form.east, form.north].some((s) => s === '') || v.some(isNaN) || v[0] >= v[2] || v[1] >= v[3]) return undefined;
    return { westBoundLongitude: v[0], southBoundLatitude: v[1], eastBoundLongitude: v[2], northBoundLatitude: v[3] };
  }, [form.west, form.south, form.east, form.north]);

  /** Pre-fill the form from harvested properties. `refresh` re-applies extent/place (CSV mapping changes). */
  function applyExtract(x: ExtractResult, refresh = false) {
    setExtracted(x);
    const b = x.bbox;
    const counties = b ? countiesInExtent(b) : [];
    const place = b
      ? counties.length > 20 ? 'Kenya (national)' : counties.length ? counties.join(', ') : `${nearestCounty(b)} (approx.)`
      : '';
    setForm((f) => ({
      ...f,
      title: f.title || x.suggestedTitle,
      epsg: x.epsg ?? f.epsg,
      repType: x.spatialRepresentationType,
      resolution: x.resolution ? String(x.resolution) : f.resolution,
      ...(b && {
        west: b.westBoundLongitude.toFixed(5), east: b.eastBoundLongitude.toFixed(5),
        south: b.southBoundLatitude.toFixed(5), north: b.northBoundLatitude.toFixed(5),
        place: f.place && !refresh ? f.place : place,
      }),
    }));
  }

  function clearFiles() {
    setFiles([]);
    setExtracted(null);
    setFileError(undefined);
    setCsv(null);
    setWb(null);
  }

  async function onFiles(list: File[]) {
    // A table (CSV / Excel) is always a single file; replace any previous selection
    const fmt = detectFormat(list);
    const next = fmt === 'CSV' || fmt === 'XLSX' ? list.slice(0, 1) : [...files, ...list];
    setFiles(next);
    setExtracted(null);
    setFileError(undefined);
    setCsv(null);
    setWb(null);
    const msg = validateSelection(next);
    // Shapefile parts may arrive one by one — only report hard errors
    if (msg && !msg.includes('missing required')) return setFileError(msg);
    if (msg) return;
    setBusy(true);
    try {
      if (detectFormat(next) === 'CSV') {
        startMapping(await parseCsv(next[0]));
      } else if (detectFormat(next) === 'XLSX') {
        const workbook = await readWorkbook(next[0]);
        const sheet = guessSheet(workbook);
        loadSheet(workbook, sheet, guessHeaderRow(workbook.sheets.find((s) => s.name === sheet)!.rows));
      } else {
        applyExtract(await extractMetadata(next));
      }
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Could not read the file.');
    } finally {
      setBusy(false);
    }
  }

  const next = () => {
    const e = validate(step, form, files);
    if (step === 0 && csvError) e.files = csvError;
    if (step === 0 && !extracted && !e.files) e.files = fileError ?? 'File could not be read.';
    setErrors(e);
    if (!Object.keys(e).length) {
      setStep((s) => s + 1);
      window.scrollTo({ top: 0 });
    }
  };

  async function submit(publication: DatasetRecord['publication']) {
    for (let s = 0; s < 5; s++) {
      const e = validate(s, form, files);
      if (Object.keys(e).length) {
        setErrors(e);
        return setStep(s);
      }
    }
    setBusy(true);
    setSubmitError(undefined);
    try {
      const upload = csv ? [await keptColumnsFile(files[0], csv.table, csv.mapping)] : files;
      setSaved(await datasetRepository.create(buildRecord(form, extracted!, publication, user?.id, csvAttributes()), upload));
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not upload the dataset.');
    } finally {
      setBusy(false);
    }
  }

  function csvAttributes() {
    return csvAnalysis?.attributes.map(({ name, type }) => ({ name, type }));
  }

  if (saved) {
    return (
      <>
        <div className="page-header"><h1>Upload dataset</h1></div>
        <InlineNotification
          kind="success" hideCloseButton lowContrast
          title="Dataset registered."
          subtitle={`"${saved.metadata.title}" was saved to the catalogue as ${saved.publication === 'draft' ? 'a draft' : 'pending review'}. File identifier ${saved.id}.`}
        />
        <div style={{ display: 'flex', gap: 1, marginTop: 24 }}>
          <Button kind="secondary" onClick={() => { setSaved(null); clearFiles(); setForm(initial); setStep(0); }}>
            Upload another
          </Button>
          <Button onClick={() => navigate(`/datasets/${saved.id}`)}>View record</Button>
        </div>
      </>
    );
  }

  const fmtList = Object.values(SUPPORTED_FORMATS).map((f) => f.name).join(', ');

  return (
    <>
      <div className="page-header">
        <h1>Upload dataset</h1>
        <p>
          Register a dataset with ISO 19115 core metadata. Spatial extent, reference system and technical properties are
          harvested from the file where possible; fields marked mandatory follow the ISO 19115 core profile.
        </p>
      </div>

      <div className="wizard">
        <div className="wizard__steps">
          <ProgressIndicator currentIndex={step} spaceEqually onChange={(i: number) => i < step && setStep(i)}>
            {STEPS.map((s) => <ProgressStep key={s.label} label={s.label} secondaryLabel={s.desc} />)}
          </ProgressIndicator>
        </div>

        <div className="wizard__body">
          {step === 0 && (
            <>
              <div>
                <h2 className="section-title">Select data file</h2>
                <p className="section-desc">
                  Accepted for ingest: {fmtList}. For Shapefiles upload a .zip or select the .shp, .shx, .dbf and .prj
                  together. For a CSV or Excel (.xlsx) table you choose the sheet, the latitude/longitude columns and which
                  other columns to keep. The upload format only matters here: after approval rasters are published as WMS/WCS and
                  vectors as WFS/OGC API – Features, and users choose the output format. The file is stored on the
                  server; for tables, only the columns you keep are sent.
                </p>
              </div>
              <FileUploaderDropContainer
                accept={ACCEPTED_EXTENSIONS}
                multiple
                labelText="Drag and drop files here or click to browse"
                onAddFiles={(_e: unknown, { addedFiles }: { addedFiles: File[] }) => onFiles(addedFiles)}
              />
              {files.map((f) => (
                <FileUploaderItem
                  key={f.name}
                  name={`${f.name} — ${formatBytes(f.size)}`}
                  status={busy ? 'uploading' : 'edit'}
                  invalid={!!fileError}
                  onDelete={() => {
                    if (csv || wb) return clearFiles();
                    setFiles((l) => l.filter((x) => x !== f));
                    setExtracted(null);
                    setFileError(undefined);
                  }}
                />
              ))}
              {busy && <InlineLoading description="Reading file headers…" />}
              {wb && (
                <SheetPicker
                  workbook={wb.workbook}
                  sheet={wb.sheet}
                  headerRow={wb.headerRow}
                  onSheet={(s) => loadSheet(wb.workbook, s, guessHeaderRow(wb.workbook.sheets.find((x) => x.name === s)!.rows))}
                  onHeaderRow={(r) => loadSheet(wb.workbook, wb.sheet, r)}
                />
              )}
              {wb?.error && (
                <InlineNotification kind="error" lowContrast hideCloseButton title="Can't use this sheet as a table." subtitle={wb.error} />
              )}
              {csv && (
                <CsvMapper
                  table={csv.table}
                  mapping={csv.mapping}
                  onMapping={(mapping) => setCsv({ ...csv, mapping })}
                  analysis={csvAnalysis}
                  error={errors.files && csvError ? csvError : undefined}
                />
              )}
              {(fileError || (errors.files && !csv && !wb)) && !busy && (
                <InlineNotification kind="error" lowContrast hideCloseButton title="Cannot use this file." subtitle={fileError ?? errors.files} />
              )}
              {extracted && (
                <>
                  <InlineNotification kind="success" lowContrast hideCloseButton title={`${SUPPORTED_FORMATS[extracted.format].name} detected.`}
                    subtitle="The following properties were harvested and pre-filled into the metadata form." />
                  <dl className="harvest-list">
                    <div><dt>Format</dt><dd>{SUPPORTED_FORMATS[extracted.format].name}</dd></div>
                    <div><dt>Size</dt><dd>{formatBytes(extracted.size)}</dd></div>
                    <div><dt>CRS</dt><dd className="mono">{extracted.epsg ? `EPSG:${extracted.epsg}` : 'Unknown'}</dd></div>
                    <div><dt>Representation</dt><dd>{extracted.spatialRepresentationType}</dd></div>
                    <div>
                      <dt>Will be served as</dt>
                      <dd>{servedAs(extracted.spatialRepresentationType === 'grid' ? 'raster' : 'vector')}</dd>
                    </div>
                    {extracted.resolution && <div><dt>Resolution</dt><dd>{extracted.resolution} m</dd></div>}
                    {Object.entries(extracted.technical).map(([k, v]) => (
                      <div key={k}><dt>{k}</dt><dd>{typeof v === 'number' ? formatNumber(v) : v}</dd></div>
                    ))}
                    {extracted.bbox && (
                      <div style={{ gridColumn: '1 / -1' }}>
                        <dt>Extent (WGS 84)</dt>
                        <dd className="mono">
                          {[extracted.bbox.westBoundLongitude, extracted.bbox.southBoundLatitude, extracted.bbox.eastBoundLongitude, extracted.bbox.northBoundLatitude].map((n) => n.toFixed(4)).join(', ')}
                        </dd>
                      </div>
                    )}
                  </dl>
                  {extracted.warnings.map((w) => (
                    <InlineNotification key={w} kind="warning" lowContrast hideCloseButton title="Check:" subtitle={w} />
                  ))}
                </>
              )}
            </>
          )}

          {step === 1 && (
            <>
              <div>
                <h2 className="section-title">Identification</h2>
                <p className="section-desc">Describes what the resource is. <span className="iso-ref">MD_DataIdentification</span></p>
              </div>
              <TextInput labelText="Title (mandatory)" helperText="CI_Citation.title" {...field('title')} />
              <TextInput labelText="Alternate title" helperText="Acronym or short name" {...field('alternateTitle')} />
              <TextArea labelText="Abstract (mandatory)" helperText="Brief narrative summary of the content" rows={4} {...field('abstract')} />
              <TextArea labelText="Purpose" rows={2} {...field('purpose')} />
              <div className="form-grid">
                <FilterableMultiSelect
                  id="f-topics"
                  titleText="Topic category (mandatory)"
                  helperText="MD_TopicCategoryCode"
                  placeholder="Choose categories"
                  items={TOPIC_CATEGORIES.map((t) => ({ id: t.code, label: t.label }))}
                  itemToString={(i) => i?.label ?? ''}
                  initialSelectedItems={TOPIC_CATEGORIES.filter((t) => form.topics.includes(t.code)).map((t) => ({ id: t.code, label: t.label }))}
                  onChange={({ selectedItems }) => set('topics', (selectedItems ?? []).map((i) => i.id as TopicCategoryCode))}
                  invalid={!!errors.topics}
                  invalidText={errors.topics}
                />
                <TextInput labelText="Keywords" helperText="Comma separated, e.g. land cover, Sentinel-2" {...field('keywords')} />
                <TextInput type="date" labelText="Creation date (mandatory)" helperText="CI_DateTypeCode: creation" {...field('creationDate')} />
                <Select labelText="Progress status" helperText="MD_ProgressCode" {...field('status')}>
                  {PROGRESS_CODES.map((c) => <SelectItem key={c} value={c} text={c} />)}
                </Select>
                <Select labelText="Maintenance frequency" helperText="MD_MaintenanceFrequencyCode" {...field('maintenance')}>
                  {MAINTENANCE_CODES.map((c) => <SelectItem key={c} value={c} text={c} />)}
                </Select>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div>
                <h2 className="section-title">Extent and reference system</h2>
                <p className="section-desc">
                  Bounding box in WGS 84 decimal degrees. <span className="iso-ref">EX_GeographicBoundingBox · MD_ReferenceSystem</span>
                </p>
              </div>
              <div className="form-grid">
                {(['west', 'east', 'south', 'north'] as const).map((k) => (
                  <TextInput key={k} labelText={`${k[0].toUpperCase()}${k.slice(1)} bound ${k === 'west' || k === 'east' ? 'longitude' : 'latitude'}`}
                    inputMode="decimal" {...field(k)} invalid={!!errors.bbox} invalidText={k === 'west' ? errors.bbox : undefined} />
                ))}
              </div>
              <ExtentMap extent={previewBox} fitTo={previewBox ? 'data' : 'kenya'} height={320} />
              <div className="form-grid">
                <TextInput labelText="Geographic description" helperText="County or place names covered" {...field('place')} />
                <Select labelText="Native reference system" helperText="Harvested from the file where possible"
                  id="f-epsg-select" value={COMMON_CRS.some((c) => c.code === form.epsg) ? form.epsg : 'other'}
                  onChange={(e) => e.target.value !== 'other' && set('epsg', e.target.value)}>
                  {COMMON_CRS.map((c) => <SelectItem key={c.code} value={c.code} text={c.label} />)}
                  <SelectItem value="other" text="Other (enter EPSG code)" />
                </Select>
                <TextInput labelText="EPSG code" {...field('epsg')} />
                <Select labelText="Spatial representation" helperText="MD_SpatialRepresentationTypeCode" {...field('repType')}>
                  {['vector', 'grid', 'textTable', 'tin'].map((c) => <SelectItem key={c} value={c} text={c} />)}
                </Select>
                {form.repType === 'grid' ? (
                  <NumberInput id="f-resolution" label="Ground resolution (m)" min={0} step={0.1} allowEmpty
                    value={form.resolution} onChange={(_e, { value }) => set('resolution', String(value ?? ''))} />
                ) : (
                  <NumberInput id="f-scale" label="Equivalent scale (1 : n)" min={0} step={1000} allowEmpty
                    value={form.scale} onChange={(_e, { value }) => set('scale', String(value ?? ''))} />
                )}
                <TextInput type="date" labelText="Temporal extent begin" {...field('tBegin')} />
                <TextInput type="date" labelText="Temporal extent end" {...field('tEnd')} />
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <div>
                <h2 className="section-title">Constraints and data quality</h2>
                <p className="section-desc">
                  How the data may be used and how it was produced. <span className="iso-ref">MD_LegalConstraints · MD_SecurityConstraints · LI_Lineage</span>
                </p>
              </div>
              <Checkbox id="f-publicData" checked={form.publicData} onChange={(_, { checked }) => set('publicData', checked)}
                labelText="This data is public: it holds no personal, confidential or restricted information, and we may share it"
                invalid={!!errors.publicData} invalidText={errors.publicData} />
              <TextArea labelText="Use limitation" rows={2} {...field('useLimitation')} />
              <div className="form-grid">
                <Select labelText="Licence" helperText="MD_LegalConstraints: how others may use the data" {...field('license')}>
                  {LICENCES.map((l) => <SelectItem key={l.id} value={l.id} text={l.label} />)}
                </Select>
              </div>
              <TextArea labelText="Lineage statement (mandatory)" helperText="Sources and processing steps used to produce the dataset" rows={4} {...field('lineage')} />
            </>
          )}

          {step === 4 && (
            <>
              <div>
                <h2 className="section-title">Responsible parties</h2>
                <p className="section-desc">Who to contact about the dataset. <span className="iso-ref">CI_ResponsibleParty</span></p>
              </div>
              <div className="form-grid">
                <TextInput labelText="Organisation (mandatory)" {...field('pocOrg')} readOnly={!hasRole(user, 'admin')}
                  helperText={hasRole(user, 'admin') ? undefined : 'You upload for your own organisation. Change it in your profile.'} />
                <TextInput labelText="Individual name" {...field('pocName')} />
                <TextInput labelText="Position" {...field('pocPosition')} />
                <TextInput labelText="Email (mandatory)" type="email" {...field('pocEmail')} />
                <TextInput labelText="Phone" type="tel" {...field('pocPhone')} />
                <Select labelText="Role" helperText="CI_RoleCode" {...field('pocRole')}>
                  {ROLE_CODES.map((c) => <SelectItem key={c} value={c} text={c} />)}
                </Select>
              </div>
              <Checkbox id="f-mdSame" labelText="Metadata contact is the same as the dataset point of contact"
                checked={form.mdSame} onChange={(_, { checked }) => set('mdSame', checked)} />
              {!form.mdSame && (
                <div className="form-grid">
                  <TextInput labelText="Metadata contact organisation" {...field('mdOrg')} />
                  <TextInput labelText="Metadata contact name" {...field('mdName')} />
                  <TextInput labelText="Metadata contact email" type="email" {...field('mdEmail')} />
                </div>
              )}
            </>
          )}

          {step === 5 && extracted && (
            <>
              <div>
                <h2 className="section-title">Review</h2>
                <p className="section-desc">
                  Check the generated ISO 19139 record. Submitting for review sends it to your organisation's administrator; saving as a
                  draft keeps it private.
                </p>
              </div>
              <div>
                <h3 className="section-title">Distribution (after ingest)</h3>
                <p className="section-desc">
                  The uploaded {SUPPORTED_FORMATS[extracted.format].name} is only the source. Once approved, the dataset is
                  served through these APIs and users pick their own output format.
                </p>
                <ServiceEndpoints record={buildRecord(form, extracted, 'draft', undefined, csvAttributes())} preview />
              </div>
              <h3 className="section-title">ISO 19139 record</h3>
              <CodeSnippet type="multi" feedback="Copied" maxCollapsedNumberOfRows={24} wrapText>
                {toIso19139(buildRecord(form, extracted, 'draft', undefined, csvAttributes()))}
              </CodeSnippet>
            </>
          )}
        </div>

        {submitError && <InlineNotification kind="error" lowContrast title="Not saved." subtitle={submitError} onClose={() => setSubmitError(undefined)} />}
        <div className="wizard__footer">
          {step > 0 && (
            <Button kind="secondary" renderIcon={ArrowLeft} onClick={() => setStep((s) => s - 1)}>
              Back
            </Button>
          )}
          {step < 5 ? (
            <Button renderIcon={ArrowRight} onClick={next} disabled={busy}>
              Next
            </Button>
          ) : (
            <>
              <Button kind="secondary" onClick={() => submit('draft')} disabled={busy}>
                Save as draft
              </Button>
              <Button renderIcon={Checkmark} onClick={() => submit('pendingReview')} disabled={busy}>
                {busy ? 'Uploading…' : 'Submit for review'}
              </Button>
            </>
          )}
        </div>
      </div>
    </>
  );
}
