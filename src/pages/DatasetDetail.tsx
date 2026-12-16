import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Breadcrumb, BreadcrumbItem, Button, ButtonSet, CodeSnippet, InlineNotification, Loading, Tab, TabList, TabPanel,
  TabPanels, Tabs, Tag,
} from '@carbon/react';
import { Checkmark, Close, DocumentRequirements, Download, Task, TrashCan, WarningAltFilled } from '@carbon/icons-react';
import RequestDataModal from '../components/RequestDataModal';
import { requestRepository, REQUESTS_CHANGED } from '../db/requests';
import type { DataRequest } from '../types/requests';
import DangerConfirmModal from '../components/DangerConfirmModal';
import { datasetRepository } from '../db/repository';
import type { DatasetRecord, PublicationStatus, ResponsibleParty } from '../types/iso19115';
import { LICENCES, TOPIC_CATEGORIES } from '../types/iso19115';
import { downloadXml, toIso19139 } from '../lib/iso19139';
import { bboxAreaKm2, countiesInExtent } from '../lib/coverage';
import { formatBytes, formatDate, formatNumber } from '../lib/format';
import ExtentMap from '../components/ExtentMap';
import { DataTypeTag, FormatTag, ServiceTags, StatusTag } from '../components/StatusTag';
import ServiceEndpoints from '../components/ServiceEndpoints';
import ProcessingPanel from '../components/ProcessingPanel';
import { useAuth } from '../auth';
import { manages } from '../types/auth';
import { useOrganisations } from '../db/organisations';
import { dataTypeOf, endpointsFor } from '../lib/services';

function Row({ term, iso, children }: { term: string; iso?: string; children: React.ReactNode }) {
  return (
    <>
      <dt>
        {term}
        {iso && <div className="iso-ref">{iso}</div>}
      </dt>
      <dd>{children ?? '—'}</dd>
    </>
  );
}

const party = (p: ResponsibleParty) => (
  <>
    {p.individualName && <div>{p.individualName}{p.positionName ? `, ${p.positionName}` : ''}</div>}
    <div>{p.organisationName}</div>
    <div><a href={`mailto:${p.email}`}>{p.email}</a>{p.phone ? ` · ${p.phone}` : ''}</div>
    <div className="iso-ref">role: {p.role}</div>
  </>
);

export default function DatasetDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const organisations = useOrganisations();
  const [rec, setRec] = useState<DatasetRecord | null | undefined>(undefined);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [openRequest, setOpenRequest] = useState<DataRequest | undefined>();
  const [error, setError] = useState<string>();

  // Does the signed-in user already have an open request for this dataset?
  useEffect(() => {
    if (!user || !id) return setOpenRequest(undefined);
    const check = () => requestRepository.openFor(id).then(setOpenRequest, () => {});
    check();
    window.addEventListener(REQUESTS_CHANGED, check);
    return () => window.removeEventListener(REQUESTS_CHANGED, check);
  }, [user, id]);

  useEffect(() => {
    const load = () => datasetRepository.get(id!).then((r) => setRec(r ?? null), () => {}); // ApiStatus reports failures
    load();
    window.addEventListener('kadh:db-changed', load);
    return () => window.removeEventListener('kadh:db-changed', load);
  }, [id]);

  if (rec === undefined) return <Loading withOverlay={false} />;
  if (rec === null)
    return <InlineNotification kind="error" title="Not found" subtitle="This dataset does not exist in the catalogue." hideCloseButton />;

  const m = rec.metadata;
  const b = m.geographicExtent;
  const counties = countiesInExtent(b);
  const isOwner = !!user && user.id === rec.ownerId;
  const org = organisations.find((o) => o.name === m.pointOfContact.organisationName);
  const licence = LICENCES.find((l) => l.id === m.otherConstraints);
  const canReview = manages(user, m.pointOfContact.organisationName);
  const canSubmit = isOwner || canReview;
  const canDelete = canReview || (isOwner && rec.publication !== 'published');
  // Data owners (uploader or custodian organisation) don't request their own data
  const isDataOwner = isOwner || (!!user?.organisationVerified && user.organisation === m.pointOfContact.organisationName);
  const setStatus = (status: PublicationStatus) => {
    setError(undefined);
    datasetRepository.updateStatus(rec.id, status).catch((e: Error) => setError(e.message));
  };
  const canRequest = rec.publication === 'published' && !isDataOwner;

  return (
    <>
      <div className="page-header">
        <Breadcrumb noTrailingSlash>
          <BreadcrumbItem href="/catalogue" onClick={(e: React.MouseEvent) => { e.preventDefault(); navigate('/catalogue'); }}>
            Data catalogue
          </BreadcrumbItem>
          <BreadcrumbItem isCurrentPage>{m.title}</BreadcrumbItem>
        </Breadcrumb>
        <div className="page-header__row">
          <div>
            <h1>
              {m.title} <StatusTag status={rec.publication} size="md" />
            </h1>
            <p>{m.abstract}</p>
            <div className="org-strip" style={{ borderInlineStartColor: org?.accent }}>
              {org?.logo && <img className="org-logo" src={org.logo} alt="" />}
              <div>
                <div>
                  {rec.publication === 'published' ? 'Published by' : 'From'}{' '}
                  {org?.website ? <a href={org.website} target="_blank" rel="noreferrer nofollow">{org.name}</a> : m.pointOfContact.organisationName}
                  {' · '}
                  {licence ? <a href={licence.url} target="_blank" rel="noreferrer">{licence.id}</a> : m.otherConstraints}
                </div>
                {org?.description && <div className="org-strip__about">{org.description}</div>}
              </div>
            </div>
          </div>
          <ButtonSet>
            {rec.publication === 'pendingReview' && canReview && (
              <>
                <Button kind="secondary" renderIcon={Close} onClick={() => setStatus('rejected')}>
                  Reject
                </Button>
                <Button kind="primary" renderIcon={Checkmark} onClick={() => setStatus('published')}>
                  Approve &amp; publish
                </Button>
              </>
            )}
            {(rec.publication === 'draft' || rec.publication === 'rejected') && canSubmit && (
              <Button kind="primary" onClick={() => setStatus('pendingReview')}>
                Submit for review
              </Button>
            )}
            <Button kind="tertiary" renderIcon={Download} onClick={() => downloadXml(rec)}>
              ISO 19139 XML
            </Button>
            {canRequest && (
              openRequest ? (
                <Button kind="secondary" renderIcon={Task} onClick={() => navigate('/account?tab=requests')}>
                  Your request {openRequest.reference}
                </Button>
              ) : (
                <Button
                  kind="primary"
                  renderIcon={DocumentRequirements}
                  onClick={() => (user ? setRequestOpen(true) : navigate('/login', { state: { from: `/datasets/${rec.id}` } }))}
                >
                  Request raw data
                </Button>
              )
            )}
          </ButtonSet>
          {canRequest && <RequestDataModal open={requestOpen} record={rec} onClose={() => setRequestOpen(false)} />}
        </div>
      </div>

      {error && <InlineNotification kind="error" lowContrast title={error} onClose={() => setError(undefined)} />}

      <Tabs>
        <TabList aria-label="Dataset sections">
          <Tab>Overview</Tab>
          <Tab>Access &amp; APIs</Tab>
          <Tab>ISO 19115 metadata</Tab>
          <Tab>XML (ISO 19139)</Tab>
        </TabList>
        <TabPanels>
          <TabPanel>
            <div className="panel-grid">
              <section className="panel">
                <div className="panel__title">{rec.hasFile ? 'Data on the map' : 'Geographic extent'}</div>
                <ExtentMap datasets={[rec]} fitTo="data" height={360} />
              </section>
              <section className="panel">
                <div className="panel__title">Summary</div>
                <dl className="meta-dl">
                  <Row term="Structure"><DataTypeTag type={dataTypeOf(rec)} /></Row>
                  <Row term="Access (APIs)"><ServiceTags record={rec} /></Row>
                  <Row term="Source format (ingest)"><FormatTag format={rec.format} /> <span className="mono">{rec.fileName}</span></Row>
                  <Row term="Size">{formatBytes(m.transferSize)}</Row>
                  <Row term="Extent area">≈ {formatNumber(bboxAreaKm2(b))} km²</Row>
                  <Row term="Counties (centroid)">{counties.length ? `${counties.length}: ${counties.join(', ')}` : 'None'}</Row>
                  <Row term="Reference system"><span className="mono">EPSG:{m.referenceSystem.code}</span></Row>
                  {Object.entries(rec.technical).map(([k, v]) => (
                    <Row key={k} term={k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())}>
                      {typeof v === 'number' ? formatNumber(v) : v}
                    </Row>
                  ))}
                  <Row term="Uploaded">{formatDate(rec.uploadedAt)} by {rec.uploadedBy}</Row>
                </dl>
              </section>
              {!!rec.attributes?.length && (
                <section className="panel panel--wide">
                  <div className="panel__title">Attribute schema ({rec.attributes.length})</div>
                  <dl className="meta-dl">
                    {rec.attributes.map((a) => (
                      <Row key={a.name} term={a.name}>{a.type}</Row>
                    ))}
                  </dl>
                </section>
              )}
            </div>
            {canDelete && (
              <section className="danger-zone" aria-labelledby="danger-zone-title">
                <div className="danger-zone__head" id="danger-zone-title">
                  <WarningAltFilled size={20} aria-hidden="true" />
                  Danger zone
                </div>
                <div className="danger-zone__row">
                  <div>
                    <div className="danger-zone__title">Delete this dataset</div>
                    <p className="danger-zone__desc">
                      Permanently removes the record, its data file
                      {rec.publication === 'published' ? ' and its live OGC services' : ''}. This can't be undone.
                    </p>
                  </div>
                  <Button kind="danger" renderIcon={TrashCan} onClick={() => setDeleteOpen(true)}>
                    Delete dataset
                  </Button>
                </div>
              </section>
            )}
            <DangerConfirmModal
              open={deleteOpen}
              label="Delete dataset"
              heading={`Delete "${m.title}"?`}
              consequences={[
                <>
                  The ISO 19115 record (<span className="mono">{m.fileIdentifier.slice(0, 8)}…</span>) is removed from the
                  catalogue. Searches and catalogue harvesters will no longer find it.
                </>,
                ...(rec.publication === 'published'
                  ? [
                      <>
                        The {endpointsFor(rec).map((e) => e.short).join(' and ')} services for this dataset are switched off.
                        Maps, scripts and apps using them — including through API keys — will stop working.
                      </>,
                    ]
                  : [<>The submission and its review status are discarded.</>]),
                <>
                  The stored data file <span className="mono">{rec.fileName}</span> ({formatBytes(m.transferSize)}) is
                  permanently deleted.
                </>,
                <>To get it back, someone would have to upload the data and write the metadata again.</>,
              ]}
              details={[
                { term: 'Status', value: <StatusTag status={rec.publication} /> },
                { term: 'Structure', value: <DataTypeTag type={dataTypeOf(rec)} /> },
                { term: 'Size', value: formatBytes(m.transferSize) },
                { term: 'Custodian', value: m.pointOfContact.organisationName },
              ]}
              confirmLabel="Yes, delete permanently"
              cancelLabel="No, keep this dataset"
              countdown={5}
              onCancel={() => setDeleteOpen(false)}
              onConfirm={async () => {
                await datasetRepository.remove(rec.id);
                setDeleteOpen(false);
                navigate('/catalogue', { state: { deleted: m.title } });
              }}
            />
          </TabPanel>

          <TabPanel>
            <section className="panel">
              <div className="panel__title">OGC services</div>
              <ServiceEndpoints record={rec} />
            </section>
            {dataTypeOf(rec) === 'raster' && (
              <section className="panel" style={{ marginTop: 16 }}>
                <div className="panel__title">Processing — OGC API – Processes</div>
                <ProcessingPanel record={rec} />
              </section>
            )}
          </TabPanel>

          <TabPanel>
            <section className="panel">
              <dl className="meta-dl">
                <Row term="File identifier" iso="MD_Metadata.fileIdentifier"><span className="mono">{m.fileIdentifier}</span></Row>
                <Row term="Metadata standard" iso="metadataStandardName">{m.metadataStandardName} v{m.metadataStandardVersion}</Row>
                <Row term="Metadata date" iso="dateStamp">{new Date(m.dateStamp).toLocaleString('en-KE')}</Row>
                <Row term="Metadata language / charset" iso="language, characterSet">{m.language} / {m.characterSet}</Row>
                <Row term="Hierarchy level" iso="hierarchyLevel">{m.hierarchyLevel}</Row>
                <Row term="Metadata contact" iso="contact">{party(m.contact)}</Row>
                <Row term="Title" iso="CI_Citation.title">{m.title}</Row>
                {m.alternateTitle && <Row term="Alternate title" iso="alternateTitle">{m.alternateTitle}</Row>}
                <Row term="Reference dates" iso="CI_Citation.date">
                  {m.dates.map((d) => <div key={d.dateType}>{d.date} ({d.dateType})</div>)}
                </Row>
                <Row term="Abstract" iso="abstract">{m.abstract}</Row>
                {m.purpose && <Row term="Purpose" iso="purpose">{m.purpose}</Row>}
                <Row term="Progress status" iso="status">{m.status}</Row>
                <Row term="Point of contact" iso="pointOfContact">{party(m.pointOfContact)}</Row>
                <Row term="Keywords" iso="descriptiveKeywords">
                  <div className="tag-row">{m.keywords.map((k) => <Tag key={k} type="gray" size="sm">{k}</Tag>)}</div>
                </Row>
                <Row term="Topic category" iso="topicCategory">
                  {m.topicCategory.map((t) => TOPIC_CATEGORIES.find((c) => c.code === t)?.label ?? t).join(', ')}
                </Row>
                <Row term="Spatial representation" iso="spatialRepresentationType">{m.spatialRepresentationType}</Row>
                <Row term="Spatial resolution" iso="spatialResolution">
                  {m.spatialResolutionMetres ? `${m.spatialResolutionMetres} m` : m.equivalentScale ? `1:${formatNumber(m.equivalentScale)}` : '—'}
                </Row>
                <Row term="Resource language" iso="language">{m.resourceLanguage}</Row>
                <Row term="Maintenance frequency" iso="maintenanceAndUpdateFrequency">{m.maintenanceFrequency}</Row>
                <Row term="Bounding box (WGS 84)" iso="EX_GeographicBoundingBox">
                  <span className="mono">
                    W {b.westBoundLongitude.toFixed(4)} · E {b.eastBoundLongitude.toFixed(4)} · S {b.southBoundLatitude.toFixed(4)} · N {b.northBoundLatitude.toFixed(4)}
                  </span>
                </Row>
                <Row term="Geographic description" iso="EX_Extent.description">{m.geographicDescription}</Row>
                <Row term="Temporal extent" iso="EX_TemporalExtent">{m.temporalExtent ? `${m.temporalExtent.begin} → ${m.temporalExtent.end}` : '—'}</Row>
                <Row term="Reference system" iso="MD_ReferenceSystem">{m.referenceSystem.codeSpace}:{m.referenceSystem.code}</Row>
                <Row term="Use limitation" iso="useLimitation">{m.useLimitation}</Row>
                <Row term="Access constraints" iso="accessConstraints">{m.accessConstraints} — {m.otherConstraints}</Row>
                <Row term="Security classification" iso="classification">{m.classification}</Row>
                <Row term="Distribution" iso="MD_Distribution">
                  Via OGC services ({endpointsFor(rec).map((e) => e.protocol).join(', ')}); ingested from {m.distributionFormat.name} {m.distributionFormat.version}
                </Row>
                <Row term="Transfer size" iso="transferSize">{(m.transferSize / 1024 / 1024).toFixed(2)} MB</Row>
                <Row term="Lineage" iso="LI_Lineage.statement">{m.lineage}</Row>
              </dl>
            </section>
          </TabPanel>

          <TabPanel>
            <CodeSnippet type="multi" feedback="Copied" maxCollapsedNumberOfRows={30} wrapText>
              {toIso19139(rec)}
            </CodeSnippet>
          </TabPanel>
        </TabPanels>
      </Tabs>
    </>
  );
}
