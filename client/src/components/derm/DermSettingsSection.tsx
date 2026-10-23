import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SETTINGS_KINDS, dermApi, type SettingsKind, type SkinLesion } from '../../api/derm';
import { isApiError } from '../../api/client';
import { Alert, Button, Checkbox, Input, SegmentedControl } from '../ui';

/** 038 (MVP v1.34 §27.3 DM8, FR-017): the settings each kind of dermatology procedure records — mirrors the server's rules. */
const FIELDS: Record<SettingsKind, readonly { key: string; type: 'text' | 'number'; step?: string }[]> = {
  laser: [
    { key: 'device', type: 'text' },
    { key: 'wavelength_nm', type: 'number', step: '1' },
    { key: 'fluence_j_cm2', type: 'number', step: '0.1' },
    { key: 'spot_mm', type: 'number', step: '0.1' },
    { key: 'pulses', type: 'number', step: '1' },
    { key: 'area', type: 'text' },
  ],
  cryotherapy: [
    { key: 'cycles', type: 'number', step: '1' },
    { key: 'freeze_seconds', type: 'number', step: '1' },
  ],
  injection: [
    { key: 'product', type: 'text' },
    { key: 'dose', type: 'text' },
    { key: 'units', type: 'number', step: '0.1' },
    { key: 'sites', type: 'text' },
  ],
};

/** The starter services' usual kind (by their seeded English name); the doctor can pick another. */
const KIND_OF_SERVICE: Readonly<Record<string, SettingsKind>> = {
  'Laser hair removal session': 'laser',
  'Laser skin session': 'laser',
  'Phototherapy session': 'laser',
  Cryotherapy: 'cryotherapy',
  'Wart removal': 'cryotherapy',
  'Intralesional injection': 'injection',
  'Botulinum toxin injection': 'injection',
  'Dermal filler injection': 'injection',
};

export const kindForService = (name: string | null | undefined): SettingsKind => (name && KIND_OF_SERVICE[name]) || 'laser';

export interface DermSettingsSectionProps {
  /** The saved procedure (settings belong to a procedure — a new one is saved first). */
  procedureId: string | null;
  patientId: string;
  serviceName?: string | null;
  canWrite: boolean;
}

export function DermSettingsSection({ procedureId, patientId, serviceName, canWrite }: DermSettingsSectionProps) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<SettingsKind>(kindForService(serviceName));
  const [values, setValues] = useState<Record<string, string>>({});
  const [lesions, setLesions] = useState<SkinLesion[]>([]);
  const [treated, setTreated] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!procedureId) return;
    let cancelled = false;
    void Promise.all([dermApi.settings(procedureId), dermApi.skin(patientId)])
      .then(([saved, skin]) => {
        if (cancelled) return;
        setLesions(skin.lesions.filter((l) => l.status === 'active'));
        if (saved) {
          setKind(saved.kind);
          setValues(Object.fromEntries(Object.entries(saved.settings).map(([k, v]) => [k, v === null ? '' : String(v)])));
          setTreated(saved.lesion_ids);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [procedureId, patientId]);

  if (!procedureId) {
    return <p className="text-sm text-text-secondary">{t('derm.settings.save_first')}</p>;
  }

  const save = async () => {
    setBusy(true);
    setMessage(null);
    const settings = Object.fromEntries(
      FIELDS[kind]
        .filter((f) => (values[f.key] ?? '').trim() !== '')
        .map((f) => [f.key, f.type === 'number' ? Number(values[f.key].replace(',', '.')) : values[f.key].trim()]),
    );
    try {
      await dermApi.saveSettings(procedureId, { kind, settings, lesion_ids: treated });
      setMessage({ kind: 'success', text: t('derm.settings.saved') });
    } catch (err) {
      setMessage({ kind: 'error', text: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <fieldset className="space-y-ds-3 rounded-md border border-border p-ds-3">
      <legend className="px-ds-1 text-md font-semibold text-text">{t('derm.settings.title')}</legend>
      {message && <Alert variant={message.kind}>{message.text}</Alert>}
      <SegmentedControl
        name="derm-settings-kind"
        label={t('derm.settings.kind')}
        value={kind}
        disabled={!canWrite}
        onChange={(v) => v && setKind(v)}
        options={SETTINGS_KINDS.map((k) => ({ value: k, label: t(`derm.settings.kinds.${k}`) }))}
      />
      <div className="grid grid-cols-1 gap-ds-3 sm:grid-cols-2">
        {FIELDS[kind].map((f) => (
          <Input name={`derm-fields-${f.key}`}
            key={f.key}
            label={t(`derm.settings.fields.${f.key}`)}
            type={f.type}
            inputMode={f.type === 'number' ? 'decimal' : undefined}
            step={f.step}
            dir={f.type === 'number' ? 'ltr' : undefined}
            disabled={!canWrite}
            value={values[f.key] ?? ''}
            onChange={(e) => setValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
          />
        ))}
      </div>
      {lesions.length > 0 && (
        <div className="space-y-ds-1">
          <p className="text-sm font-medium text-text">{t('derm.settings.treated')}</p>
          <div className="flex flex-wrap gap-ds-3">
            {lesions.map((l) => (
              <Checkbox
                key={l.id}
                label={`#${l.number} · ${t(`derm.sites.${l.body_site}`)}`}
                disabled={!canWrite}
                checked={treated.includes(l.id)}
                onChange={(e) => setTreated((prev) => (e.target.checked ? [...prev, l.id] : prev.filter((id) => id !== l.id)))}
              />
            ))}
          </div>
        </div>
      )}
      {canWrite && (
        <Button size="sm" variant="secondary" isLoading={busy} onClick={save}>
          {t('derm.settings.save')}
        </Button>
      )}
    </fieldset>
  );
}

export default DermSettingsSection;
