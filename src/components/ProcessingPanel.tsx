import {
  Accordion, AccordionItem, CodeSnippet, InlineNotification, StructuredListBody, StructuredListCell,
  StructuredListHead, StructuredListRow, StructuredListWrapper, Tag,
} from '@carbon/react';
import type { DatasetRecord } from '../types/iso19115';
import { processesFor } from '../lib/processes';
import { OGC_API, SERVICES, servicesLive } from '../lib/services';

/** OGC API – Processes offered for a raster dataset */
export default function ProcessingPanel({ record }: { record: DatasetRecord }) {
  const offers = processesFor(record);
  if (!offers.length) return null;
  const live = servicesLive(record);

  return (
    <div className="processing">
      <p className="endpoint__desc">
        Run analysis on the server instead of downloading the whole raster. Send a POST request with your inputs;
        add <code>Prefer: respond-async</code> for long jobs. Requires an API key with the{' '}
        <code>processes:execute</code> scope.
      </p>
      {!live && (
        <InlineNotification kind="info" lowContrast hideCloseButton title="Not available yet."
          subtitle="Processing opens for this raster once an administrator of the organisation publishes it." />
      )}
      <div className="iso-ref">
        {SERVICES['OGCAPI:Processes'].protocol} · catalogue <span className="mono">{OGC_API}/processes</span>
      </div>

      <Accordion align="start">
        {offers.map(({ def, available, reason, curl }) => (
          <AccordionItem
            key={def.id}
            title={
              <span className="processing__title">
                <span>{def.title}</span>
                {available ? (
                  <Tag type={live ? 'green' : 'gray'} size="sm">{live ? 'Available' : 'Pending'}</Tag>
                ) : (
                  <Tag type="outline" size="sm">Not applicable</Tag>
                )}
              </span>
            }
          >
            <div className="processing__body">
              <p>{def.description}</p>
              <p className="endpoint__desc"><strong>Example use:</strong> {def.useCase}</p>
              {!available && <p className="danger-modal__error">{reason}</p>}

              <StructuredListWrapper isCondensed aria-label={`${def.title} inputs`}>
                <StructuredListHead>
                  <StructuredListRow head>
                    <StructuredListCell head>Input</StructuredListCell>
                    <StructuredListCell head>Type</StructuredListCell>
                    <StructuredListCell head>Description</StructuredListCell>
                  </StructuredListRow>
                </StructuredListHead>
                <StructuredListBody>
                  {def.inputs.map((i) => (
                    <StructuredListRow key={i.name}>
                      <StructuredListCell className="mono">
                        {i.name}{i.required ? ' *' : ''}
                      </StructuredListCell>
                      <StructuredListCell>{i.type}</StructuredListCell>
                      <StructuredListCell>{i.description}</StructuredListCell>
                    </StructuredListRow>
                  ))}
                </StructuredListBody>
              </StructuredListWrapper>
              <p className="endpoint__desc"><strong>Output:</strong> {def.outputs} · <span className="mono">process id: {def.id}</span></p>

              {available && (
                <>
                  <div className="endpoint__desc">Example request</div>
                  <CodeSnippet type="multi" feedback="Copied" wrapText aria-label={`${def.title} example request`}>
                    {curl}
                  </CodeSnippet>
                </>
              )}
            </div>
          </AccordionItem>
        ))}
      </Accordion>

      <div>
        <div className="endpoint__desc">Asynchronous jobs</div>
        <CodeSnippet type="multi" feedback="Copied" wrapText aria-label="Job status and results">
          {`# The execution response returns a job id (Location header)\ncurl -H "X-API-Key: <your-api-key>" "${OGC_API}/jobs/<jobId>?f=json"          # status: accepted | running | successful | failed\ncurl -H "X-API-Key: <your-api-key>" "${OGC_API}/jobs/<jobId>/results?f=json"  # links to the outputs`}
        </CodeSnippet>
      </div>
    </div>
  );
}
