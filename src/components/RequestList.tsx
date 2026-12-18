import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  DataTable, Table, TableBody, TableCell, TableContainer, TableExpandedRow, TableExpandHeader, TableExpandRow,
  TableHead, TableHeader, TableRow, TableToolbar, TableToolbarContent, Dropdown,
} from '@carbon/react';
import type { DataRequest, RequestStatus } from '../types/requests';
import { REQUEST_STATUS } from '../types/requests';
import RequestPipeline, { RequestStatusTag } from './RequestPipeline';
import { formatDate } from '../lib/format';

interface Props {
  title: string;
  description: string;
  requests: DataRequest[];
  /** Which party's name to show in the table: the requester (owner view) or the data owner (requester view) */
  counterpart: 'requester' | 'custodian';
  /** Extra content (actions) under each expanded request */
  renderActions: (r: DataRequest) => ReactNode;
  emptyText: string;
}

const ALL = { id: '', label: 'All statuses' };
const STATUS_ITEMS = [ALL, ...Object.entries(REQUEST_STATUS).map(([id, s]) => ({ id, label: s.label }))];

/** Expandable table of data requests with full details, pipeline and history. */
export default function RequestList({ title, description, requests, counterpart, renderActions, emptyText }: Props) {
  const [status, setStatus] = useState(ALL);
  const rows = requests.filter((r) => !status.id || r.status === (status.id as RequestStatus));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const headers = [
    { key: 'reference', header: 'Reference' },
    { key: 'dataset', header: 'Dataset' },
    { key: 'party', header: counterpart === 'requester' ? 'Requested by' : 'Data owner' },
    { key: 'updated', header: 'Last update' },
    { key: 'status', header: 'Status' },
  ];

  return (
    <DataTable rows={rows.map((r) => ({ id: r.id, reference: r.reference }))} headers={headers}>
      {({ rows: tableRows, headers, getTableProps, getHeaderProps, getRowProps, getTableContainerProps, getExpandHeaderProps }) => (
        <TableContainer title={title} description={description} {...getTableContainerProps()}>
          <TableToolbar aria-label="Request filters">
            <TableToolbarContent>
              <div className="toolbar-filters">
                <Dropdown id={`rq-filter-${counterpart}`} titleText="" hideLabel label="Status" type="inline" items={STATUS_ITEMS}
                  itemToString={(i) => (i ? `Status: ${i.label}` : '')} selectedItem={status}
                  onChange={({ selectedItem }) => setStatus(selectedItem ?? ALL)} />
              </div>
            </TableToolbarContent>
          </TableToolbar>
          <Table {...getTableProps()}>
            <TableHead>
              <TableRow>
                <TableExpandHeader {...getExpandHeaderProps()} />
                {headers.map((h) => <TableHeader {...getHeaderProps({ header: h })} key={h.key}>{h.header}</TableHeader>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {tableRows.map((row) => {
                const r = byId.get(row.id);
                if (!r) return null; // DataTable can hold a removed row for one render
                return [
                  <TableExpandRow {...getRowProps({ row })} key={row.id}>
                    <TableCell className="mono">{r.reference}</TableCell>
                    <TableCell>{r.datasetTitle}</TableCell>
                    <TableCell>
                      {counterpart === 'requester' ? `${r.requester.name} · ${r.requester.organisation}` : r.custodian.organisation}
                    </TableCell>
                    <TableCell>{formatDate(r.updatedAt)}</TableCell>
                    <TableCell><RequestStatusTag status={r.status} /></TableCell>
                  </TableExpandRow>,
                  row.isExpanded && (
                    <TableExpandedRow colSpan={headers.length + 1} key={`${row.id}-x`}>
                      <div className="req-detail">
                        <div className="req-detail__grid">
                          <dl className="meta-dl">
                            <dt>Dataset</dt><dd><Link to={`/datasets/${r.datasetId}`}>{r.datasetTitle}</Link></dd>
                            <dt>Purpose</dt><dd>{r.purposeCategory}{r.projectTitle ? ` — ${r.projectTitle}` : ''}</dd>
                            <dt>Intended use</dt><dd>{r.purpose}</dd>
                            <dt>Area</dt><dd>{r.area.scope === 'all' ? 'Whole dataset' : r.area.counties.join(', ')}</dd>
                            <dt>Format</dt><dd>{r.format}</dd>
                            <dt>Needed by</dt><dd>{r.neededBy ? formatDate(r.neededBy) : 'No deadline'}</dd>
                          </dl>
                          <dl className="meta-dl">
                            <dt>Requested by</dt>
                            <dd>
                              <div>{r.requester.name}{r.requester.position ? `, ${r.requester.position}` : ''}</div>
                              <div>{r.requester.organisation}</div>
                              <div><a href={`mailto:${r.requester.email}`}>{r.requester.email}</a>{r.requester.phone ? ` · ${r.requester.phone}` : ''}</div>
                            </dd>
                            <dt>Data owner</dt>
                            <dd>
                              <div>{r.custodian.organisation}</div>
                              {r.custodian.name && <div>{r.custodian.name}</div>}
                              <div><a href={`mailto:${r.custodian.email}`}>{r.custodian.email}</a></div>
                            </dd>
                            <dt>Conditions</dt><dd>{r.acceptedTerms ? 'Accepted by requester' : '—'}</dd>
                            {r.delivery && (
                              <>
                                <dt>Download</dt>
                                <dd>
                                  <a href={r.delivery.url} target="_blank" rel="noreferrer">{r.reference}.zip</a>
                                  <div className="iso-ref">Link expires {formatDate(r.delivery.expiresAt)}</div>
                                </dd>
                              </>
                            )}
                          </dl>
                        </div>
                        <RequestPipeline request={r} />
                        {renderActions(r)}
                      </div>
                    </TableExpandedRow>
                  ),
                ];
              })}
              {!tableRows.length && (
                <TableRow>
                  <TableCell colSpan={headers.length + 1} className="table-empty">{requests.length ? 'No requests with this status.' : emptyText}</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </DataTable>
  );
}
