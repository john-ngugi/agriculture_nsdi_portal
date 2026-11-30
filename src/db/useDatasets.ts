import { useCallback, useEffect, useState } from 'react';
import type { DatasetRecord } from '../types/iso19115';
import { datasetRepository, type DatasetQuery } from './repository';

export function useDatasets(query: DatasetQuery = {}) {
  const [data, setData] = useState<DatasetRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const key = JSON.stringify(query);

  const load = useCallback(async () => {
    setLoading(true);
    setData(await datasetRepository.list(JSON.parse(key) as DatasetQuery));
    setLoading(false);
  }, [key]);

  useEffect(() => {
    load();
    const onChange = () => load();
    window.addEventListener('nsdi:db-changed', onChange);
    return () => window.removeEventListener('nsdi:db-changed', onChange);
  }, [load]);

  return { data, loading, reload: load };
}
