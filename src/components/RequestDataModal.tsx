import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Button, Checkbox, ComposedModal, FilterableMultiSelect, InlineNotification, ModalBody, ModalFooter, ModalHeader,
  RadioButton, RadioButtonGroup, Select, SelectItem, TextArea, TextInput,
} from '@carbon/react';
import type { DatasetRecord } from '../types/iso19115';
import type { DataRequest } from '../types/requests';
import { PURPOSE_CATEGORIES } from '../types/requests';
import { useAuth } from '../auth';
import { requestRepository } from '../db/requests';
import { dataTypeOf } from '../lib/services';
import { countiesInExtent } from '../lib/coverage';
import { COUNTIES } from '../lib/kenya';
import RequestPipeline from './RequestPipeline';

const FORMATS = {
  raster: ['Cloud Optimized GeoTIFF', 'GeoTIFF', 'NetCDF', 'Original upload format'],
  vector: ['GeoPackage', 'Shapefile (zipped)', 'GeoJSON', 'CSV (points / attributes only)', 'Original upload format'],
};
const MIN_PURPOSE = 30;

interface Props {
  open: boolean;
  record: DatasetRecord;
  onClose: () => void;
}

/** "Request raw data" form: pre-filled from the user's profile, shared with the data owner. */
export default function RequestDataModal({ open, record, onClose }: Props) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const m = record.metadata;
  const type = dataTypeOf(record);

  const countyOptions = useMemo(() => {
    const inside = countiesInExtent(m.geographicExtent);
    return (inside.length ? inside : COUNTIES.map((c) => c.name)).map((n) => ({ id: n, label: n }));
  }, [m.geographicExtent]);

  const blank = () => ({
    organisation: user?.organisation ?? '',
    position: user?.position ?? '',
    phone: user?.phone ?? '',
    purposeCategory: '',
    purpose: '',
    projectTitle: '',
    scope: 'all' as 'all' | 'counties',
    counties: [] as string[],
    format: FORMATS[type][0],
    neededBy: '',
    terms: false,
  });
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<DataRequest | null>(null);

  // Fresh form each time it opens (profile may have changed)
  useEffect(() => {
    if (open) {
      setF(blank());
      setErrors({});
      setError(undefined);
      setDone(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!user) return null;
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => {
    setF((x) => ({ ...x, [k]: v }));
    setErrors((e) => {
      const { [k as string]: _gone, ...rest } = e;
      return rest;
    });
  };

  async function submit() {
    const e: Record<string, string> = {};
    if (!f.organisation.trim()) e.organisation = 'Organisation is required.';
    if (!f.purposeCategory) e.purposeCategory = 'Choose a purpose.';
    if (f.purpose.trim().length < MIN_PURPOSE) e.purpose = `Describe how you will use the data (at least ${MIN_PURPOSE} characters).`;
    if (f.scope === 'counties' && !f.counties.length) e.counties = 'Choose at least one county.';
    if (f.neededBy && f.neededBy < new Date().toISOString().slice(0, 10)) e.neededBy = 'Choose a future date.';
    if (!f.terms) e.terms = 'You must accept the conditions to submit.';
    setErrors(e);
    if (Object.keys(e).length) return;

    setBusy(true);
    setError(undefined);
    try {
      const req = await requestRepository.create({
        datasetId: record.id,
        datasetTitle: m.title,
        custodian: {
          organisation: m.pointOfContact.organisationName,
          name: m.pointOfContact.individualName,
          email: m.pointOfContact.email,
        },
        ownerId: record.ownerId,
        requester: {
          userId: user!.id, name: user!.name, email: user!.email,
          organisation: f.organisation.trim(), position: f.position.trim() || undefined, phone: f.phone.trim() || undefined,
        },
        purposeCategory: f.purposeCategory,
        purpose: f.purpose.trim(),
        projectTitle: f.projectTitle.trim() || undefined,
        area: f.scope === 'all' ? { scope: 'all' } : { scope: 'counties', counties: f.counties },
        format: f.format,
        neededBy: f.neededBy || undefined,
        acceptedTerms: true,
      });
      setDone(req);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit the request.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ComposedModal open={open} size="lg" onClose={() => { if (!busy) onClose(); return !busy; }} preventCloseOnClickOutside>
      <ModalHeader label="Request raw data" title={done ? 'Request submitted' : m.title} closeModal={onClose} />
      <ModalBody hasForm>
        {done ? (
          <div className="req-form__done">
            <InlineNotification kind="success" lowContrast hideCloseButton title="Your request was sent to the data owner."
              subtitle={`${done.custodian.organisation} will review it. You'll be notified at ${done.requester.email} when it moves on.`} />
            <div>
              <div className="req-form__section-desc">Reference</div>
              <div className="req-form__ref">{done.reference}</div>
            </div>
            <RequestPipeline request={done} showHistory={false} />
          </div>
        ) : (
          <div className="req-form">
            <InlineNotification
              kind="info"
              lowContrast
              hideCloseButton
              title="This request will be shared with the data owner."
              subtitle={`${m.pointOfContact.organisationName}${m.pointOfContact.email ? ` (${m.pointOfContact.email})` : ''} will see your name, organisation, contact details and everything you write below.`}
            />
            {error && <InlineNotification kind="error" lowContrast title={error} onClose={() => setError(undefined)} />}

            <section>
              <div className="req-form__section-title">Your details</div>
              <p className="req-form__section-desc">Filled in from your profile. Changes here apply to this request only.</p>
              <div className="form-grid">
                <TextInput id="rq-name" labelText="Name" value={user.name} readOnly />
                <TextInput id="rq-email" labelText="Email" value={user.email} readOnly />
                <TextInput id="rq-org" labelText="Organisation" value={f.organisation} onChange={(e) => set('organisation', e.target.value)}
                  invalid={!!errors.organisation} invalidText={errors.organisation} />
                <TextInput id="rq-pos" labelText="Position (optional)" value={f.position} onChange={(e) => set('position', e.target.value)} />
                <TextInput id="rq-phone" labelText="Phone (optional)" type="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} />
              </div>
            </section>

            <section>
              <div className="req-form__section-title">About your request</div>
              <p className="req-form__section-desc">Help the data owner decide quickly: be specific about how the data will be used.</p>
              <div className="req-form">
                <div className="form-grid">
                  <Select id="rq-cat" labelText="Purpose" value={f.purposeCategory} onChange={(e) => set('purposeCategory', e.target.value)}
                    invalid={!!errors.purposeCategory} invalidText={errors.purposeCategory}>
                    <SelectItem value="" text="Choose…" />
                    {PURPOSE_CATEGORIES.map((p) => <SelectItem key={p} value={p} text={p} />)}
                  </Select>
                  <TextInput id="rq-project" labelText="Project or programme name (optional)" value={f.projectTitle}
                    onChange={(e) => set('projectTitle', e.target.value)} />
                </div>
                <TextArea id="rq-purpose" labelText="How will you use the data?" rows={4} value={f.purpose}
                  onChange={(e) => set('purpose', e.target.value)} enableCounter maxCount={2000}
                  helperText="e.g. analysis planned, outputs you will produce, who will see them"
                  invalid={!!errors.purpose} invalidText={errors.purpose} />
                <RadioButtonGroup legendText="Area needed" name="rq-scope" valueSelected={f.scope}
                  onChange={(v) => set('scope', v as 'all' | 'counties')}>
                  <RadioButton id="rq-all" value="all" labelText="Whole dataset" />
                  <RadioButton id="rq-counties" value="counties" labelText="Specific counties" />
                </RadioButtonGroup>
                {f.scope === 'counties' && (
                  <FilterableMultiSelect id="rq-county-list" titleText="Counties" placeholder="Choose counties"
                    items={countyOptions} itemToString={(i) => i?.label ?? ''}
                    selectedItems={countyOptions.filter((c) => f.counties.includes(c.id))}
                    onChange={({ selectedItems }) => set('counties', (selectedItems ?? []).map((i) => i.id))}
                    invalid={!!errors.counties} invalidText={errors.counties} />
                )}
                <div className="form-grid">
                  <Select id="rq-format" labelText="Preferred format" value={f.format} onChange={(e) => set('format', e.target.value)}>
                    {FORMATS[type].map((x) => <SelectItem key={x} value={x} text={x} />)}
                  </Select>
                  <TextInput id="rq-needed" type="date" labelText="Needed by (optional)" value={f.neededBy}
                    onChange={(e) => set('neededBy', e.target.value)} invalid={!!errors.neededBy} invalidText={errors.neededBy} />
                </div>
              </div>
            </section>

            <section className="req-form__terms">
              <div><strong>Conditions set by the data owner</strong></div>
              <div>{m.useLimitation}</div>
              {m.otherConstraints && <div>Licence: {m.otherConstraints}</div>}
              <Checkbox id="rq-terms" checked={f.terms} onChange={(_, { checked }) => set('terms', checked)}
                labelText="I will use the data only for the purpose described, follow these conditions, and credit the data owner."
                invalid={!!errors.terms} invalidText={errors.terms} />
            </section>
          </div>
        )}
      </ModalBody>
      <ModalFooter>
        {done ? (
          <>
            <Button kind="secondary" onClick={onClose}>Close</Button>
            <Button kind="primary" onClick={() => { onClose(); navigate('/account?tab=requests'); }}>Track my requests</Button>
          </>
        ) : (
          <>
            <Button kind="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button kind="primary" onClick={submit} disabled={busy}>{busy ? 'Sending…' : 'Submit request'}</Button>
          </>
        )}
      </ModalFooter>
    </ComposedModal>
  );
}
