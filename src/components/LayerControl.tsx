import { useMemo, useState } from 'react';
import {
  Button, Checkbox, FilterableMultiSelect, RadioButton, RadioButtonGroup, Search, Select, SelectItem, Slider, Tag,
} from '@carbon/react';
import { ZoomIn } from '@carbon/icons-react';
import type { DatasetRecord, TopicCategoryCode } from '../types/iso19115';
import { TOPIC_CATEGORIES } from '../types/iso19115';
import { DATA_TYPE_LABEL, PROTOCOLS_FOR, SERVICES, dataTypeOf, type DataType } from '../lib/services';
import { formatNumber } from '../lib/format';
import { DATA_LIMIT } from '../db/mapData';
import {
  BASEMAPS, FOOTPRINT_LIMIT, resolveDisplay, useTypeColors, type BasemapId, type DisplayMode, type MapLayers,
} from './ExtentMap';

export interface LayerFilters {
  types: Record<DataType, boolean>;
  topics: TopicCategoryCode[];
}
export const DEFAULT_FILTERS: LayerFilters = { types: { raster: true, vector: true }, topics: [] };

/** Apply type/topic filters and individually hidden datasets */
export const applyLayerFilters = (all: DatasetRecord[], f: LayerFilters, hidden: Set<string>) =>
  all.filter(
    (d) =>
      f.types[dataTypeOf(d)] &&
      (!f.topics.length || d.metadata.topicCategory.some((t) => f.topics.includes(t))) &&
      !hidden.has(d.id),
  );

interface Props {
  layers: MapLayers;
  onLayers: (l: MapLayers) => void;
  /** All datasets in the current selection (before layer filters) */
  datasets: DatasetRecord[];
  visibleCount: number;
  filters: LayerFilters;
  onFilters: (f: LayerFilters) => void;
  hidden: Set<string>;
  onHidden: (h: Set<string>) => void;
  focusId: string | null;
  onFocus: (id: string | null) => void;
}

const TYPES: DataType[] = ['raster', 'vector'];
const MAX_RESULTS = 12;

/**
 * Scales to large catalogues: datasets are filtered by type / topic and found by
 * search instead of listed one by one; the map switches to a density grid when
 * there are too many footprints to read.
 */
export default function LayerControl(p: Props) {
  const { layers, onLayers, datasets, filters, onFilters, hidden, onHidden, focusId, onFocus } = p;
  const colors = useTypeColors();
  const [query, setQuery] = useState('');
  const set = <K extends keyof MapLayers>(k: K, v: MapLayers[K]) => onLayers({ ...layers, [k]: v });
  const effective = resolveDisplay(layers.display, p.visibleCount);

  const counts = useMemo(() => {
    const c = { raster: 0, vector: 0 };
    datasets.forEach((d) => c[dataTypeOf(d)]++);
    return c;
  }, [datasets]);

  const topicItems = useMemo(() => {
    const n = new Map<string, number>();
    datasets.forEach((d) => d.metadata.topicCategory.forEach((t) => n.set(t, (n.get(t) ?? 0) + 1)));
    return TOPIC_CATEGORIES.filter((t) => n.has(t.code)).map((t) => ({ id: t.code, label: `${t.label} (${n.get(t.code)})` }));
  }, [datasets]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return datasets
      .filter((d) => `${d.metadata.title} ${d.metadata.geographicDescription ?? ''} ${d.metadata.keywords.join(' ')}`.toLowerCase().includes(q))
      .slice(0, MAX_RESULTS + 1);
  }, [query, datasets]);

  const toggle = (id: string, show: boolean) => {
    const next = new Set(hidden);
    if (show) next.delete(id);
    else next.add(id);
    onHidden(next);
  };

  return (
    <div className="layer-control">
      <Select id="lc-basemap" labelText="Basemap" value={layers.basemap} onChange={(e) => set('basemap', e.target.value as BasemapId)}>
        {(Object.keys(BASEMAPS) as BasemapId[]).map((id) => (
          <SelectItem key={id} value={id} text={BASEMAPS[id]?.label ?? 'No basemap'} />
        ))}
      </Select>

      <div>
        <RadioButtonGroup legendText="Coverage display" name="lc-display" valueSelected={layers.display}
          onChange={(v) => set('display', v as DisplayMode)}>
          <RadioButton id="lc-auto" value="auto" labelText="Auto" />
          <RadioButton id="lc-fp" value="footprints" labelText="Footprints" />
          <RadioButton id="lc-dens" value="density" labelText="Density grid" />
        </RadioButtonGroup>
        <p className="layer-control__note">
          {effective === 'density'
            ? `Showing how many datasets cover each 0.25° cell (${formatNumber(p.visibleCount)} datasets).`
            : `Showing ${formatNumber(p.visibleCount)} individual footprints.`}{' '}
          Auto switches to the grid above {FOOTPRINT_LIMIT} datasets.
        </p>
        <div style={{ marginTop: 16 }} />
        <Checkbox id="lc-data" labelText="Draw the actual data" checked={layers.data} disabled={effective === 'density'}
          onChange={(_, { checked }) => set('data', checked)} />
        <p className="layer-control__note">
          Shapes and pictures from the uploaded files, for up to {DATA_LIMIT} datasets at once. Filter to see others. Datasets
          without a stored file keep a dashed outline of their extent.
        </p>
      </div>

      <div>
        <div className="layer-control__heading">Reference layers</div>
        <div className="layer-control__group">
          <Checkbox id="lc-boundary" labelText="Kenya boundary (generalised)" checked={layers.boundary}
            onChange={(_, { checked }) => set('boundary', checked)} />
          <Checkbox id="lc-counties" labelText="County coverage (datasets per county)" checked={layers.counties}
            onChange={(_, { checked }) => set('counties', checked)} />
        </div>
      </div>

      <div>
        <div className="layer-control__heading">Filter datasets</div>
        <div className="layer-control__group">
          {TYPES.map((t) => (
            <div className="layer-control__row" key={t}>
              <i className="layer-control__swatch" style={{ background: colors[t] }} />
              <Checkbox
                id={`lc-type-${t}`}
                labelText={`${DATA_TYPE_LABEL[t]} — ${PROTOCOLS_FOR[t].map((s) => SERVICES[s].short).join(', ')} (${formatNumber(counts[t])})`}
                checked={filters.types[t]}
                onChange={(_, { checked }) => onFilters({ ...filters, types: { ...filters.types, [t]: checked } })}
              />
            </div>
          ))}
        </div>
        <div style={{ marginTop: 16 }}>
          <FilterableMultiSelect
            id="lc-topics"
            titleText="ISO topic category"
            placeholder={filters.topics.length ? '' : 'All topics'}
            items={topicItems}
            itemToString={(i) => i?.label ?? ''}
            selectedItems={topicItems.filter((i) => filters.topics.includes(i.id as TopicCategoryCode))}
            onChange={({ selectedItems }) => onFilters({ ...filters, topics: (selectedItems ?? []).map((i) => i.id as TopicCategoryCode) })}
          />
        </div>
      </div>

      <div>
        <div className="layer-control__heading">Find a dataset</div>
        <Search
          id="lc-search"
          size="md"
          labelText="Find a dataset"
          placeholder="Title, place or keyword"
          value={query}
          onChange={(e) => setQuery(typeof e === 'string' ? e : e.target.value)}
        />
        {query && (
          <div className="layer-control__results" style={{ marginTop: 8 }}>
            {results.slice(0, MAX_RESULTS).map((d) => (
              <div key={d.id} className={`layer-result${focusId === d.id ? ' layer-result--focused' : ''}`}>
                <Checkbox id={`lc-ds-${d.id}`} labelText={d.metadata.title} title={d.metadata.title}
                  checked={!hidden.has(d.id)} onChange={(_, { checked }) => toggle(d.id, checked)} />
                <Button kind="ghost" size="sm" hasIconOnly renderIcon={ZoomIn} iconDescription="Zoom to dataset"
                  tooltipPosition="left" onClick={() => onFocus(focusId === d.id ? null : d.id)} />
              </div>
            ))}
            {!results.length && <p className="layer-control__note">No matching datasets.</p>}
            {results.length > MAX_RESULTS && <p className="layer-control__note">Showing the first {MAX_RESULTS} matches — refine your search.</p>}
          </div>
        )}
      </div>

      {(hidden.size > 0 || focusId) && (
        <div className="tag-row" style={{ alignItems: 'center' }}>
          {hidden.size > 0 && (
            <Tag type="gray" size="md" filter onClose={() => onHidden(new Set())}>
              {formatNumber(hidden.size)} hidden — show all
            </Tag>
          )}
          {focusId && (
            <Tag type="warm-gray" size="md" filter onClose={() => onFocus(null)}>
              Clear zoom
            </Tag>
          )}
        </div>
      )}

      {effective === 'footprints' && (
        <Slider id="lc-opacity" labelText="Fill opacity of extents (%)" min={0} max={60} step={5}
          value={Math.round(layers.opacity * 100)} onChange={({ value }) => set('opacity', value / 100)} hideTextInput />
      )}
    </div>
  );
}
