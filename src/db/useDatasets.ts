import { useCallback, useEffect, useState } from 'react';
import type { DatasetRecord } from '../types/iso19115';
import { DATASETS_CHANGED, datasetRepository, type DatasetQuery } from './repository';

export function useDatasets(query: DatasetQuery = {}) {
  const [data, setData] = useState<DatasetRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const key = JSON.stringify(query);

  const load = useCallback(async (isCurrent: () => boolean = () => true) => {
    setLoading(true);
    try {
      const rows = await datasetRepository.list(JSON.parse(key) as DatasetQuery);
      if (isCurrent()) setData(rows);
    } catch {
      /* ApiStatus tells the user; what was loaded before stays on screen */
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [key]);

  useEffect(() => {
    // Answers can arrive out of order when the search text changes quickly
    let latest = 0;
    const run = () => {
      const n = ++latest;
      load(() => n === latest);
    };
    run();
    window.addEventListener(DATASETS_CHANGED, run);
    return () => {
      latest = -1;
      window.removeEventListener(DATASETS_CHANGED, run);
    };
  }, [load]);

  return { data, loading, reload: () => load() };
}
