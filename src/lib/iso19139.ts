/** Serialise a DatasetMetadata record as ISO 19139 XML (gmd namespace). */
import type { DatasetRecord, ResponsibleParty } from '../types/iso19115';
import { endpointsFor, processingEndpointsFor } from './services';

const esc = (s: string | number | undefined) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const cs = (v: string | number | undefined) => `<gco:CharacterString>${esc(v)}</gco:CharacterString>`;
const code = (list: string, v: string) =>
  `<gmd:${list} codeList="http://standards.iso.org/iso/19139/resources/gmxCodelists.xml#${list}" codeListValue="${esc(v)}">${esc(v)}</gmd:${list}>`;

function party(p: ResponsibleParty, tag: string, indent: string) {
  return `${indent}<gmd:${tag}>
${indent}  <gmd:CI_ResponsibleParty>
${p.individualName ? `${indent}    <gmd:individualName>${cs(p.individualName)}</gmd:individualName>\n` : ''}${indent}    <gmd:organisationName>${cs(p.organisationName)}</gmd:organisationName>
${p.positionName ? `${indent}    <gmd:positionName>${cs(p.positionName)}</gmd:positionName>\n` : ''}${indent}    <gmd:contactInfo><gmd:CI_Contact>
${p.phone ? `${indent}      <gmd:phone><gmd:CI_Telephone><gmd:voice>${cs(p.phone)}</gmd:voice></gmd:CI_Telephone></gmd:phone>\n` : ''}${indent}      <gmd:address><gmd:CI_Address><gmd:electronicMailAddress>${cs(p.email)}</gmd:electronicMailAddress></gmd:CI_Address></gmd:address>
${indent}    </gmd:CI_Contact></gmd:contactInfo>
${indent}    <gmd:role>${code('CI_RoleCode', p.role)}</gmd:role>
${indent}  </gmd:CI_ResponsibleParty>
${indent}</gmd:${tag}>`;
}

/** CI_OnLineFunctionCode per service */
const fn = (p: string) => (p === 'OGC:WMS' ? 'browsing' : p === 'OGCAPI:Processes' ? 'information' : 'download');

export function toIso19139(rec: DatasetRecord): string {
  const m = rec.metadata;
  const b = m.geographicExtent;
  const endpoints = endpointsFor(rec);
  const onlineResources = [...endpoints, ...processingEndpointsFor(rec)];
  // Distribution formats = what users can request from the services, not the upload format
  const formats = [...new Set(endpoints.flatMap((e) => e.outputFormats))];
  return `<?xml version="1.0" encoding="UTF-8"?>
<gmd:MD_Metadata xmlns:gmd="http://www.isotc211.org/2005/gmd" xmlns:gco="http://www.isotc211.org/2005/gco"
  xmlns:gml="http://www.opengis.net/gml" xmlns:xlink="http://www.w3.org/1999/xlink">
  <gmd:fileIdentifier>${cs(m.fileIdentifier)}</gmd:fileIdentifier>
  <gmd:language>${code('LanguageCode', m.language)}</gmd:language>
  <gmd:characterSet>${code('MD_CharacterSetCode', m.characterSet)}</gmd:characterSet>
  <gmd:hierarchyLevel>${code('MD_ScopeCode', m.hierarchyLevel)}</gmd:hierarchyLevel>
${party(m.contact, 'contact', '  ')}
  <gmd:dateStamp><gco:DateTime>${esc(m.dateStamp)}</gco:DateTime></gmd:dateStamp>
  <gmd:metadataStandardName>${cs(m.metadataStandardName)}</gmd:metadataStandardName>
  <gmd:metadataStandardVersion>${cs(m.metadataStandardVersion)}</gmd:metadataStandardVersion>
  <gmd:referenceSystemInfo><gmd:MD_ReferenceSystem><gmd:referenceSystemIdentifier><gmd:RS_Identifier>
    <gmd:code>${cs(m.referenceSystem.code)}</gmd:code>
    <gmd:codeSpace>${cs(m.referenceSystem.codeSpace)}</gmd:codeSpace>
  </gmd:RS_Identifier></gmd:referenceSystemIdentifier></gmd:MD_ReferenceSystem></gmd:referenceSystemInfo>
  <gmd:identificationInfo>
    <gmd:MD_DataIdentification>
      <gmd:citation><gmd:CI_Citation>
        <gmd:title>${cs(m.title)}</gmd:title>
${m.alternateTitle ? `        <gmd:alternateTitle>${cs(m.alternateTitle)}</gmd:alternateTitle>\n` : ''}${m.dates
    .map((d) => `        <gmd:date><gmd:CI_Date><gmd:date><gco:Date>${esc(d.date)}</gco:Date></gmd:date><gmd:dateType>${code('CI_DateTypeCode', d.dateType)}</gmd:dateType></gmd:CI_Date></gmd:date>`)
    .join('\n')}
      </gmd:CI_Citation></gmd:citation>
      <gmd:abstract>${cs(m.abstract)}</gmd:abstract>
${m.purpose ? `      <gmd:purpose>${cs(m.purpose)}</gmd:purpose>\n` : ''}      <gmd:status>${code('MD_ProgressCode', m.status)}</gmd:status>
${party(m.pointOfContact, 'pointOfContact', '      ')}
      <gmd:resourceMaintenance><gmd:MD_MaintenanceInformation><gmd:maintenanceAndUpdateFrequency>${code('MD_MaintenanceFrequencyCode', m.maintenanceFrequency)}</gmd:maintenanceAndUpdateFrequency></gmd:MD_MaintenanceInformation></gmd:resourceMaintenance>
      <gmd:descriptiveKeywords><gmd:MD_Keywords>
${m.keywords.map((k) => `        <gmd:keyword>${cs(k)}</gmd:keyword>`).join('\n')}
      </gmd:MD_Keywords></gmd:descriptiveKeywords>
      <gmd:resourceConstraints><gmd:MD_LegalConstraints>
        <gmd:useLimitation>${cs(m.useLimitation)}</gmd:useLimitation>
        <gmd:accessConstraints>${code('MD_RestrictionCode', m.accessConstraints)}</gmd:accessConstraints>
${m.otherConstraints ? `        <gmd:otherConstraints>${cs(m.otherConstraints)}</gmd:otherConstraints>\n` : ''}      </gmd:MD_LegalConstraints></gmd:resourceConstraints>
      <gmd:resourceConstraints><gmd:MD_SecurityConstraints>
        <gmd:classification>${code('MD_ClassificationCode', m.classification)}</gmd:classification>
      </gmd:MD_SecurityConstraints></gmd:resourceConstraints>
      <gmd:spatialRepresentationType>${code('MD_SpatialRepresentationTypeCode', m.spatialRepresentationType)}</gmd:spatialRepresentationType>
${m.equivalentScale ? `      <gmd:spatialResolution><gmd:MD_Resolution><gmd:equivalentScale><gmd:MD_RepresentativeFraction><gmd:denominator><gco:Integer>${m.equivalentScale}</gco:Integer></gmd:denominator></gmd:MD_RepresentativeFraction></gmd:equivalentScale></gmd:MD_Resolution></gmd:spatialResolution>\n` : ''}${m.spatialResolutionMetres ? `      <gmd:spatialResolution><gmd:MD_Resolution><gmd:distance><gco:Distance uom="m">${m.spatialResolutionMetres}</gco:Distance></gmd:distance></gmd:MD_Resolution></gmd:spatialResolution>\n` : ''}      <gmd:language>${code('LanguageCode', m.resourceLanguage)}</gmd:language>
      <gmd:characterSet>${code('MD_CharacterSetCode', 'utf8')}</gmd:characterSet>
${m.topicCategory.map((t) => `      <gmd:topicCategory><gmd:MD_TopicCategoryCode>${esc(t)}</gmd:MD_TopicCategoryCode></gmd:topicCategory>`).join('\n')}
      <gmd:extent><gmd:EX_Extent>
${m.geographicDescription ? `        <gmd:description>${cs(m.geographicDescription)}</gmd:description>\n` : ''}        <gmd:geographicElement><gmd:EX_GeographicBoundingBox>
          <gmd:westBoundLongitude><gco:Decimal>${b.westBoundLongitude}</gco:Decimal></gmd:westBoundLongitude>
          <gmd:eastBoundLongitude><gco:Decimal>${b.eastBoundLongitude}</gco:Decimal></gmd:eastBoundLongitude>
          <gmd:southBoundLatitude><gco:Decimal>${b.southBoundLatitude}</gco:Decimal></gmd:southBoundLatitude>
          <gmd:northBoundLatitude><gco:Decimal>${b.northBoundLatitude}</gco:Decimal></gmd:northBoundLatitude>
        </gmd:EX_GeographicBoundingBox></gmd:geographicElement>
${m.temporalExtent ? `        <gmd:temporalElement><gmd:EX_TemporalExtent><gmd:extent><gml:TimePeriod gml:id="tp1"><gml:beginPosition>${esc(m.temporalExtent.begin)}</gml:beginPosition><gml:endPosition>${esc(m.temporalExtent.end)}</gml:endPosition></gml:TimePeriod></gmd:extent></gmd:EX_TemporalExtent></gmd:temporalElement>\n` : ''}      </gmd:EX_Extent></gmd:extent>
    </gmd:MD_DataIdentification>
  </gmd:identificationInfo>
  <gmd:distributionInfo><gmd:MD_Distribution>
${formats
    .map((f) => `    <gmd:distributionFormat><gmd:MD_Format><gmd:name>${cs(f)}</gmd:name><gmd:version gco:nilReason="inapplicable"/></gmd:MD_Format></gmd:distributionFormat>`)
    .join('\n')}
    <gmd:transferOptions><gmd:MD_DigitalTransferOptions>
      <gmd:transferSize><gco:Real>${(m.transferSize / 1024 / 1024).toFixed(3)}</gco:Real></gmd:transferSize>
${onlineResources
    .map((e) => `      <gmd:onLine><gmd:CI_OnlineResource>
        <gmd:linkage><gmd:URL>${esc(e.url)}</gmd:URL></gmd:linkage>
        <gmd:protocol>${cs(e.protocol)}</gmd:protocol>
        <gmd:name>${cs(e.resource)}</gmd:name>
        <gmd:description>${cs(e.name)}</gmd:description>
        <gmd:function><gmd:CI_OnLineFunctionCode codeList="http://standards.iso.org/iso/19139/resources/gmxCodelists.xml#CI_OnLineFunctionCode" codeListValue="${fn(e.protocol)}">${fn(e.protocol)}</gmd:CI_OnLineFunctionCode></gmd:function>
      </gmd:CI_OnlineResource></gmd:onLine>`)
    .join('\n')}
${m.onlineResource ? `      <gmd:onLine><gmd:CI_OnlineResource><gmd:linkage><gmd:URL>${esc(m.onlineResource)}</gmd:URL></gmd:linkage></gmd:CI_OnlineResource></gmd:onLine>\n` : ''}    </gmd:MD_DigitalTransferOptions></gmd:transferOptions>
  </gmd:MD_Distribution></gmd:distributionInfo>
  <gmd:dataQualityInfo><gmd:DQ_DataQuality>
    <gmd:scope><gmd:DQ_Scope><gmd:level>${code('MD_ScopeCode', m.hierarchyLevel)}</gmd:level></gmd:DQ_Scope></gmd:scope>
    <gmd:lineage><gmd:LI_Lineage><gmd:statement>${cs(`${m.lineage} Ingested from ${m.distributionFormat.name} ${m.distributionFormat.version} (${rec.fileName}).`)}</gmd:statement></gmd:LI_Lineage></gmd:lineage>
  </gmd:DQ_DataQuality></gmd:dataQualityInfo>
</gmd:MD_Metadata>
`;
}

export function downloadXml(rec: DatasetRecord) {
  const m = rec.metadata;
  const blob = new Blob([toIso19139(rec)], { type: 'application/xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${m.title.replace(/[^\w-]+/g, '_')}_iso19139.xml`;
  a.click();
  URL.revokeObjectURL(url);
}
