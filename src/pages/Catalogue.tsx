import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Button, DataTable, DataTableSkeleton, Dropdown, InlineNotification, Pagination, Table, TableBody, TableCell, TableContainer, TableHead, TableHeader,
  TableRow, TableToolbar, TableToolbarContent, TableToolbarSearch,
} from '@carbon/react';
import { CloudUpload } from '@carbon/icons-react';
import { useAuth } from '../auth';
import { useDatasets } from '../db/useDatasets';
import { formatBytes, formatDate } from '../lib/format';
import { DATA_TYPE_LABEL, PROTOCOLS_FOR, SERVICES, dataTypeOf, type DataType } from '../lib/services';
import { LICENCES, TOPIC_CATEGORIES, type PublicationStatus } from '../types/iso19115';
import { DataTypeTag, STATUS_LABELS, ServiceTags, StatusTag } from '../components/StatusTag';

const ALL = { id: '', label: 'All' };
const STRUCTURE_ITEMS = [
  ALL,
  ...(['raster', 'vector'] as DataType[]).map((t) => ({
    id: t,
    label: `${DATA_TYPE_LABEL[t]} (${PROTOCOLS_FOR[t].map((p) => SERVICES[p].short).join(', ')})`,
  })),
];
const STATUS_ITEMS = [ALL, ...Object.entries(STATUS_LABELS).map(([id, label]) => ({ id, label }))];
const TOPIC_ITEMS = [ALL, ...TOPIC_CATEGORIES.map((t) => ({ id: t.code, label: t.label }))];

const LICENCE_ITEMS = [ALL, ...LICENCES.map((l) => ({ id: l.id, label: l.id }))];

const HEADERS = [
  { key: 'title', header: 'Title' },
  { key: 'structure', header: 'Structure' },
  { key: 'services', header: 'Access (APIs)' },
  { key: 'size', header: 'Size' },
  { key: 'place', header: 'Geographic coverage' },
  { key: 'crs', header: 'Native CRS' },
  { key: 'custodian', header: 'Custodian' },
  { key: 'licence', header: 'Licence' },
  { key: 'status', header: 'Status' },
  { key: 'uploaded', header: 'Uploaded' },
];

export default function Catalogue() {
  const navigate = useNavigate();
  const location = useLocation();
  const [deleted, setDeleted] = useState<string | undefined>((location.state as { deleted?: string } | null)?.deleted);
  const [text, setText] = useState('');
  const [structure, setStructure] = useState(ALL);
  const [licence, setLicence] = useState(ALL);
  const [chosenStatus, setStatus] = useState(ALL);
  // Visitors who aren't signed in only ever see published records, so status is shown to signed-in people only
  const { user } = useAuth();
  const status = user ? chosenStatus : ALL;
  const headers = user ? HEADERS : HEADERS.filter((h) => h.key !== 'status');
  const [topic, setTopic] = useState(ALL);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const { data, loading } = useDatasets({
    text,
    dataType: (structure.id || undefined) as DataType | undefined,
    publication: (status.id || undefined) as PublicationStatus | undefined,
    topic: topic.id || undefined,
    licence: licence.id || undefined,
  });
  const byId = new Map(data.map((d) => [d.id, d]));
  const filtered = !!(text || structure.id || status.id || topic.id || licence.id);
  const emptyText = filtered ? 'No datasets match the current filters.'
    : user ? 'No datasets yet. Upload the first one from “Upload dataset”.' : 'No published datasets yet.';
  // Back to page 1 whenever the result set changes size
  const lastPage = Math.max(1, Math.ceil(data.length / pageSize));
  const current = Math.min(page, lastPage);

  // Sortable values; rich cells are rendered from the record itself
  const rows = data.map((d) => ({
    id: d.id,
    title: d.metadata.title,
    structure: dataTypeOf(d),
    services: PROTOCOLS_FOR[dataTypeOf(d)].join(' '),
    size: d.metadata.transferSize,
    place: d.metadata.geographicDescription ?? '—',
    crs: `EPSG:${d.metadata.referenceSystem.code}`,
    custodian: d.metadata.pointOfContact.organisationName,
    licence: d.metadata.otherConstraints,
    status: d.publication,
    uploaded: d.uploadedAt,
  }));

  return (
    <>
      <div className="page-header">
        <div className="page-header__row">
          <div>
            <h1>Data catalogue</h1>
            <p>
              Search datasets registered in Agric CoP. All are public, each under the open licence shown. Published rasters are available through WMS and WCS; vectors through
              WFS and OGC API – Features, in the output format of your choice.
            </p>
          </div>
        </div>
      </div>

      {deleted && (
        <div style={{ marginBottom: 16 }}>
          <InlineNotification
            kind="success"
            lowContrast
            title="Dataset deleted."
            subtitle={`"${deleted}" and its data were permanently removed.`}
            onClose={() => {
              setDeleted(undefined);
              navigate('.', { replace: true, state: null });
            }}
          />
        </div>
      )}

      {loading && !data.length ? (
        <DataTableSkeleton headers={headers} rowCount={8} />
      ) : (
        <DataTable rows={rows} headers={headers} isSortable>
          {({ rows, headers, getTableProps, getHeaderProps, getRowProps, getTableContainerProps }) => (
            <TableContainer
              title={`${data.length} dataset${data.length === 1 ? '' : 's'}`}
              description="Blue service tags are live; outlined tags are provisioned when the record is published."
              {...getTableContainerProps()}
            >
              <TableToolbar aria-label="Catalogue toolbar">
                <TableToolbarContent>
                  <TableToolbarSearch
                    persistent
                    placeholder="Search title, abstract, keywords, place"
                    onChange={(e) => {
                      setText(typeof e === 'string' ? e : (e.target as HTMLInputElement).value);
                      setPage(1);
                    }}
                  />
                  <div className="toolbar-filters">
                    <Dropdown id="f-structure" titleText="" hideLabel label="Structure" type="inline" items={STRUCTURE_ITEMS}
                      itemToString={(i) => (i ? `Structure: ${i.label}` : '')} selectedItem={structure}
                      onChange={({ selectedItem }) => { setStructure(selectedItem ?? ALL); setPage(1); }} />
                    <Dropdown id="f-licence" titleText="" hideLabel label="Licence" type="inline" items={LICENCE_ITEMS}
                      itemToString={(i) => (i ? `Licence: ${i.label}` : '')} selectedItem={licence}
                      onChange={({ selectedItem }) => { setLicence(selectedItem ?? ALL); setPage(1); }} />
                    <Dropdown id="f-topic" titleText="" hideLabel label="Topic" type="inline" items={TOPIC_ITEMS}
                      itemToString={(i) => (i ? `Topic: ${i.label}` : '')} selectedItem={topic}
                      onChange={({ selectedItem }) => { setTopic(selectedItem ?? ALL); setPage(1); }} />
                    {user && (
                      <Dropdown id="f-status" titleText="" hideLabel label="Status" type="inline" items={STATUS_ITEMS}
                        itemToString={(i) => (i ? `Status: ${i.label}` : '')} selectedItem={status}
                        onChange={({ selectedItem }) => { setStatus(selectedItem ?? ALL); setPage(1); }} />
                    )}
                  </div>
                  <Button renderIcon={CloudUpload} onClick={() => navigate('/upload')}>
                    Upload dataset
                  </Button>
                </TableToolbarContent>
              </TableToolbar>
              <Table {...getTableProps()}>
                <TableHead>
                  <TableRow>
                    {headers.map((h) => (
                      <TableHeader {...getHeaderProps({ header: h })} key={h.key}>
                        {h.header}
                      </TableHeader>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.slice((current - 1) * pageSize, current * pageSize).map((row) => {
                    const d = byId.get(row.id);
                    if (!d) return null; // DataTable can hold a removed row for one render
                    return (
                      <TableRow {...getRowProps({ row })} key={row.id} className="clickable-row" onClick={() => navigate(`/datasets/${row.id}`)}>
                        {row.cells.map((cell) => {
                          const k = cell.info.header;
                          const v = cell.value;
                          return (
                            <TableCell key={cell.id} className={k === 'crs' ? 'mono' : undefined}>
                              {k === 'structure' ? <DataTypeTag type={v} />
                                : k === 'services' ? <ServiceTags record={d} />
                                : k === 'status' ? <StatusTag status={v} />
                                : k === 'size' ? formatBytes(v)
                                : k === 'uploaded' ? formatDate(v)
                                : v}
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    );
                  })}
                  {!rows.length && (
                    <TableRow>
                      <TableCell colSpan={headers.length} className="table-empty">{emptyText}</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
              <Pagination
                page={current}
                pageSize={pageSize}
                pageSizes={[25, 50, 100]}
                totalItems={data.length}
                onChange={({ page, pageSize }) => {
                  setPage(page);
                  setPageSize(pageSize);
                }}
              />
            </TableContainer>
          )}
        </DataTable>
      )}
    </>
  );
}
