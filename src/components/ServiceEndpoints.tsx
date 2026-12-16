import { CodeSnippet, InlineNotification, Tag } from '@carbon/react';
import type { DatasetRecord } from '../types/iso19115';
import { endpointsFor, servicesLive } from '../lib/services';

/** OGC service endpoints through which a dataset is (or will be) distributed */
export default function ServiceEndpoints({ record, preview = false }: { record: DatasetRecord; preview?: boolean }) {
  const live = !preview && servicesLive(record);
  return (
    <div>
      {!live && (
        <InlineNotification
          kind="info"
          lowContrast
          hideCloseButton
          title={preview ? 'Will be provisioned on publish.' : 'Not live yet.'}
          subtitle="These endpoints are created on the map server when an administrator of the organisation approves the record. Users then choose the output format through the API."
        />
      )}
      {endpointsFor(record).map((e) => (
        <div className="endpoint" key={e.protocol}>
          <div className="endpoint__head">
            <div>
              <div className="endpoint__name">{e.name}</div>
              <div className="endpoint__desc">{e.description}</div>
            </div>
            <Tag type={live ? 'green' : 'gray'} size="sm">{live ? 'Live' : 'Pending'}</Tag>
          </div>
          <div className="iso-ref">
            {e.protocol} · resource <span className="mono">{e.resource}</span>
          </div>
          <CodeSnippet type="single" feedback="Copied" aria-label={`${e.name} capabilities URL`}>
            {e.url}
          </CodeSnippet>
          <div className="endpoint__desc">Example request</div>
          <CodeSnippet type="single" feedback="Copied" aria-label={`${e.name} example request`}>
            {e.example}
          </CodeSnippet>
          <div className="tag-row">
            {e.outputFormats.map((f) => (
              <Tag key={f} type="outline" size="sm">{f}</Tag>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
