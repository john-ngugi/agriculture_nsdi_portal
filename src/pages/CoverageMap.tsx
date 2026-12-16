import { useMemo, useState } from 'react';
import {
  Checkbox, StructuredListBody, StructuredListCell, StructuredListHead, StructuredListRow, StructuredListWrapper, Tab,
  TabList, TabPanel, TabPanels, Tabs,
} from '@carbon/react';
import { useDatasets } from '../db/useDatasets';
import { countyCoverage, kenyaCoveragePercent } from '../lib/coverage';
import { formatNumber } from '../lib/format';
import ExtentMap, { DEFAULT_LAYERS, TypeLegend, resolveDisplay, type MapLayers } from '../components/ExtentMap';
import LayerControl, { DEFAULT_FILTERS, applyLayerFilters, type LayerFilters } from '../components/LayerControl';

const LAYERS_KEY = 'kadh.coverage.layers';

/** County circles would cover the data, so they start switched off */
const START: MapLayers = { ...DEFAULT_LAYERS, counties: false };

function initialLayers(): MapLayers {
  try {
    return { ...START, ...JSON.parse(localStorage.getItem(LAYERS_KEY) ?? '{}') };
  } catch {
    return START;
  }
}

export default function CoverageMap() {
  const [publishedOnly, setPublishedOnly] = useState(false);
  const [layers, setLayersState] = useState<MapLayers>(initialLayers);
  const [filters, setFilters] = useState<LayerFilters>(DEFAULT_FILTERS);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [focusId, setFocusId] = useState<string | null>(null);
  const { data } = useDatasets({ publication: publishedOnly ? 'published' : undefined });

  const setLayers = (l: MapLayers) => {
    setLayersState(l);
    try {
      localStorage.setItem(LAYERS_KEY, JSON.stringify(l));
    } catch {
      /* ignore */
    }
  };

  // Statistics follow what is switched on in the layer control
  const visible = useMemo(() => applyLayerFilters(data, filters, hidden), [data, filters, hidden]);
  const counties = useMemo(() => countyCoverage(visible), [visible]);
  const coverage = useMemo(() => kenyaCoveragePercent(visible), [visible]);
  const focus = focusId ? (data.find((d) => d.id === focusId) ?? null) : null;
  const gaps = counties.filter((c) => !c.datasets);
  const ranked = [...counties].sort((a, b) => b.datasets - a.datasets || a.name.localeCompare(b.name));

  return (
    <>
      <div className="page-header">
        <div className="page-header__row">
          <div>
            <h1>Coverage map</h1>
            <p>
              {formatNumber(visible.length)} of {formatNumber(data.length)} datasets shown. They cover{' '}
              <strong>{coverage.toFixed(1)}%</strong> of Kenya's land area; {gaps.length}{' '}
              {gaps.length === 1 ? 'county has' : 'counties have'} no data. Use the layers panel to filter, find a
              dataset, or switch between the data and a density grid. Percentages are worked out from each dataset's extent.
            </p>
          </div>
          <Checkbox id="cov-pub" labelText="Published datasets only" checked={publishedOnly}
            onChange={(_, { checked }) => setPublishedOnly(checked)} />
        </div>
      </div>

      <div className="panel-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))' }}>
        <section className="panel" style={{ gridColumn: 'span 2', minWidth: 0 }}>
          <ExtentMap datasets={visible} counties={counties} layers={layers} focus={focus} height={640} />
          {resolveDisplay(layers.display, visible.length) === 'footprints' && <TypeLegend />}
        </section>
        <section className="panel" style={{ maxHeight: 700, overflowY: 'auto' }}>
          <Tabs>
            <TabList aria-label="Map side panel" contained fullWidth>
              <Tab>Layers</Tab>
              <Tab>Counties</Tab>
            </TabList>
            <TabPanels>
              <TabPanel>
                <LayerControl
                  layers={layers} onLayers={setLayers}
                  datasets={data} visibleCount={visible.length}
                  filters={filters} onFilters={setFilters}
                  hidden={hidden} onHidden={setHidden}
                  focusId={focusId} onFocus={setFocusId}
                />
              </TabPanel>
              <TabPanel>
                <StructuredListWrapper isCondensed aria-label="Datasets per county">
                  <StructuredListHead>
                    <StructuredListRow head>
                      <StructuredListCell head>County</StructuredListCell>
                      <StructuredListCell head>Visible datasets</StructuredListCell>
                    </StructuredListRow>
                  </StructuredListHead>
                  <StructuredListBody>
                    {ranked.map((c) => (
                      <StructuredListRow key={c.code}>
                        <StructuredListCell>
                          {String(c.code).padStart(3, '0')} {c.name}
                        </StructuredListCell>
                        <StructuredListCell style={{ color: c.datasets ? undefined : 'var(--cds-support-error)' }}>
                          {formatNumber(c.datasets)}
                        </StructuredListCell>
                      </StructuredListRow>
                    ))}
                  </StructuredListBody>
                </StructuredListWrapper>
              </TabPanel>
            </TabPanels>
          </Tabs>
        </section>
      </div>
    </>
  );
}
