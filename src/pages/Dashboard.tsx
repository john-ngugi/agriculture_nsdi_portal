import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Button, DataTable, SkeletonText, Table, TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow,
} from '@carbon/react';
import { Api, ChartArea, ChartPie, CloudUpload, DataBase, Map as MapIcon, Report, Time } from '@carbon/icons-react';
import { AreaChart, DonutChart, SimpleBarChart, ScaleTypes } from '@carbon/charts-react';
import { useDatasets } from '../db/useDatasets';
import { countyCoverage, kenyaCoveragePercent } from '../lib/coverage';
import { formatBytes, formatDate, formatNumber } from '../lib/format';
import { DATA_TYPE_LABEL, PROTOCOLS_FOR, dataTypeOf, servicesLive, type DataType } from '../lib/services';
import { TOPIC_CATEGORIES, type DatasetRecord } from '../types/iso19115';
import ExtentMap, { FOOTPRINT_LIMIT, TypeLegend, useTypeColors } from '../components/ExtentMap';
import { DataTypeTag, ServiceTags, StatusTag } from '../components/StatusTag';
import ServiceStatusPanel from '../components/ServiceStatusPanel';
import EmptyState from '../components/EmptyState';
import { useAuth } from '../auth';
import { useChartTheme } from '../theme';

const topicLabel = (code: string) => TOPIC_CATEGORIES.find((t) => t.code === code)?.label ?? code;
const TYPES: DataType[] = ['raster', 'vector'];

export default function Dashboard() {
  const { data, loading } = useDatasets();
  const { user } = useAuth();
  const navigate = useNavigate();
  // Visitors who aren't signed in only ever see published datasets
  const none = user ? 'No datasets yet' : 'No published datasets yet';
  const firstUpload = user ? 'Charts fill in as datasets are uploaded.' : 'Charts fill in as datasets are published.';
  /** Skeleton while loading, a placeholder when there is nothing to draw, otherwise the chart */
  const chart = (hasData: boolean, title: string, icon: Parameters<typeof EmptyState>[0]['icon'], draw: () => React.ReactNode) =>
    loading ? <div className="empty-state" style={{ minHeight: 320 }}><SkeletonText paragraph lineCount={4} /></div>
      : hasData ? draw() : <EmptyState title={title} text={firstUpload} icon={icon} />;
  const chartTheme = useChartTheme();
  const typeColors = useTypeColors();
  const typeScale = Object.fromEntries(TYPES.map((t) => [DATA_TYPE_LABEL[t], typeColors[t]]));

  const stats = useMemo(() => {
    const totalSize = data.reduce((s, d) => s + d.metadata.transferSize, 0);
    const counties = countyCoverage(data);
    const byType = TYPES.map((t) => {
      const rows = data.filter((d) => dataTypeOf(d) === t);
      return { group: DATA_TYPE_LABEL[t], count: rows.length, size: rows.reduce((s, d) => s + d.metadata.transferSize, 0) };
    });
    // Only published datasets have live services
    const published = data.filter(servicesLive);
    const topicCounts = new Map<string, number>();
    data.forEach((d) => d.metadata.topicCategory.forEach((t) => topicCounts.set(t, (topicCounts.get(t) ?? 0) + 1)));
    const byTopic = [...topicCounts.entries()]
      .map(([t, value]) => ({ group: topicLabel(t), value }))
      .sort((a, b) => a.value - b.value);

    const months = new Map<string, number>();
    [...data]
      .sort((a, b) => a.uploadedAt.localeCompare(b.uploadedAt))
      .forEach((d) => {
        const m = d.uploadedAt.slice(0, 7) + '-01';
        months.set(m, (months.get(m) ?? 0) + d.metadata.transferSize);
      });
    let running = 0;
    const growth = [...months.entries()].map(([date, size]) => {
      running += size;
      return { group: 'Cumulative volume (GB)', date, value: +(running / 1024 ** 3).toFixed(2) };
    });

    return {
      totalSize,
      coverage: kenyaCoveragePercent(data),
      publishedCoverage: kenyaCoveragePercent(published),
      hiResCoverage: kenyaCoveragePercent(
        data.filter((d) => dataTypeOf(d) === 'raster' && (d.metadata.spatialResolutionMetres ?? Infinity) <= 10),
      ),
      counties,
      countiesCovered: counties.filter((c) => c.datasets > 0).length,
      pending: data.filter((d) => d.publication === 'pendingReview').length,
      endpoints: published.reduce((n, d) => n + PROTOCOLS_FOR[dataTypeOf(d)].length, 0),
      publishedCount: published.length,
      byType,
      byTopic,
      growth,
    };
  }, [data]);

  const kpis = [
    { label: 'Datasets', icon: DataBase, value: formatNumber(data.length), note: `${stats.pending} awaiting review` },
    { label: 'Live API endpoints', icon: Api, value: formatNumber(stats.endpoints), note: `${stats.publishedCount} published datasets` },
    { label: 'Total data volume', icon: Report, value: formatBytes(stats.totalSize), note: 'Sum of ISO transferSize' },
    {
      label: 'Kenya land area covered',
      icon: MapIcon,
      value: `${stats.coverage.toFixed(1)}%`,
      note: `${stats.publishedCoverage.toFixed(1)}% by published data`,
    },
    { label: 'Counties with data', icon: MapIcon, value: `${stats.countiesCovered} / 47`, note: 'Centroid within extent' },
    { label: 'High-res raster coverage', icon: MapIcon, value: `${stats.hiResCoverage.toFixed(1)}%`, note: 'Raster ≤ 10 m resolution' },
    {
      label: 'Last upload',
      icon: Time,
      value: data[0] ? formatDate(data[0].uploadedAt) : '—',
      note: data[0]?.metadata.title ?? '',
    },
  ];

  const common = { resizable: true, toolbar: { enabled: false }, theme: chartTheme } as const;

  return (
    <>
      <div className="page-header">
        <div className="page-header__row">
          <div>
            <h1>Agricultural data overview</h1>
            <p>
              Datasets registered in Agric CoP with ISO 19115 metadata. Published rasters are served as WMS/WCS
              and vectors as WFS/OGC API – Features.
            </p>
          </div>
          <Button renderIcon={CloudUpload} onClick={() => navigate('/upload')}>
            Upload dataset
          </Button>
        </div>
      </div>

      <section className="kpi-grid" aria-label="Key figures">
        {kpis.map(({ label, icon: Icon, value, note }) => (
          <div className="kpi" key={label}>
            <div className="kpi__label">
              <Icon size={16} />
              {label}
            </div>
            {loading ? <SkeletonText heading /> : <div className="kpi__value">{value}</div>}
            <div className="kpi__note">{note}</div>
          </div>
        ))}
      </section>

      <div className="panel-grid panel-grid--flow">
        <section className="panel panel--wide">
          <div className="panel__title">
            <span>Spatial coverage of Kenya</span>
          </div>
          <ExtentMap datasets={data} counties={stats.counties} height={520} />
          {!loading && !data.length && <p className="panel__empty-note">{none}: dataset footprints appear on this map once they are added.</p>}
          {!!data.length && data.length <= FOOTPRINT_LIMIT && <TypeLegend />}
        </section>

        <section className="panel">
          <div className="panel__title">Datasets by data type</div>
          {chart(data.length > 0, none, ChartPie, () => <DonutChart
            data={stats.byType.map((f) => ({ group: f.group, value: f.count }))}
            options={{
              ...common,
              title: '',
              height: '320px',
              donut: { center: { label: 'Datasets' } },
              color: { scale: typeScale },
              legend: { alignment: 'center' },
            }}
          />)}
        </section>

        <section className="panel">
          <div className="panel__title">Datasets by ISO topic category</div>
          {chart(stats.byTopic.length > 0, data.length ? 'No topic categories recorded' : none, undefined, () => <SimpleBarChart
            data={stats.byTopic}
            options={{
              ...common,
              title: '',
              height: '320px',
              axes: {
                left: { mapsTo: 'group', scaleType: ScaleTypes.LABELS },
                bottom: { mapsTo: 'value', title: 'Datasets' },
              },
              color: { scale: Object.fromEntries(stats.byTopic.map((t) => [t.group, typeColors.raster])) },
              legend: { enabled: false },
            }}
          />)}
        </section>

        <section className="panel panel--wide">
          <div className="panel__title">Catalogue growth</div>
          {chart(stats.growth.length > 0, none, ChartArea, () => <AreaChart
            data={stats.growth}
            options={{
              ...common,
              title: '',
              height: '320px',
              axes: {
                bottom: { mapsTo: 'date', scaleType: ScaleTypes.TIME },
                left: { mapsTo: 'value', title: 'GB', scaleType: ScaleTypes.LINEAR },
              },
              color: { scale: { 'Cumulative volume (GB)': typeColors.raster } },
              legend: { enabled: false },
              curve: 'curveStepAfter',
            }}
          />)}
        </section>
      </div>

      <section className="panel panel--wide panel--spaced">
        <div className="panel__title">Service status</div>
        <ServiceStatusPanel />
      </section>

      <RecentTable data={data.slice(0, 6)} loading={loading} empty={`${none}.`} onOpen={(id) => navigate(`/datasets/${id}`)} />
    </>
  );
}

function RecentTable({ data, loading, empty, onOpen }: {
  data: DatasetRecord[]; loading: boolean; empty: string; onOpen: (id: string) => void;
}) {
  const byId = new Map(data.map((d) => [d.id, d]));
  return (
    <DataTable
      rows={data.map((d) => ({ id: d.id, title: d.metadata.title, uploaded: d.uploadedAt }))}
      headers={[
        { key: 'title', header: 'Title' },
        { key: 'type', header: 'Type' },
        { key: 'services', header: 'Access (APIs)' },
        { key: 'size', header: 'Size' },
        { key: 'place', header: 'Coverage' },
        { key: 'status', header: 'Status' },
        { key: 'uploaded', header: 'Uploaded' },
      ]}
    >
      {({ rows, headers, getTableProps, getHeaderProps, getRowProps, getTableContainerProps }) => (
        <TableContainer title="Recent uploads" description="Latest records added to the catalogue" {...getTableContainerProps()}>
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
              {rows.map((row) => {
                const d = byId.get(row.id);
                if (!d) return null; // DataTable can hold a removed row for one render
                return (
                  <TableRow {...getRowProps({ row })} key={row.id} className="clickable-row" onClick={() => onOpen(row.id)}>
                    <TableCell>{d.metadata.title}</TableCell>
                    <TableCell><DataTypeTag type={dataTypeOf(d)} /></TableCell>
                    <TableCell><ServiceTags record={d} /></TableCell>
                    <TableCell>{formatBytes(d.metadata.transferSize)}</TableCell>
                    <TableCell>{d.metadata.geographicDescription}</TableCell>
                    <TableCell><StatusTag status={d.publication} /></TableCell>
                    <TableCell>{formatDate(d.uploadedAt)}</TableCell>
                  </TableRow>
                );
              })}
              {!rows.length && (
                <TableRow>
                  <TableCell colSpan={headers.length} className="table-empty">
                    {loading ? 'Loading…' : `${empty} New uploads will be listed here.`}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </DataTable>
  );
}
