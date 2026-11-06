import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Input, Select } from '../ui';
import type { EInvoiceSettings, TaxDetails } from '../../api/einvoicing';

/** 063 (spec FR-002): the clinic's tax details - the VAT number, legal names and national address ZATCA asks for. Read-only for anyone who may not manage. */
const FIELDS = ['vat_number', 'legal_name', 'legal_name_en', 'address_building', 'address_street', 'address_district', 'address_city', 'address_postal', 'cr_number'] as const;
const LTR = new Set<string>(['vat_number', 'address_building', 'address_postal', 'cr_number', 'legal_name_en']);

interface Props {
  settings: EInvoiceSettings | null;
  canManage: boolean;
  busy: boolean;
  /** The environment cannot change while a unit exists for the current one. */
  environmentLocked: boolean;
  errors?: Record<string, string>;
  onClearField?: (field: string) => void;
  onSave: (values: TaxDetails) => void;
}

export default function TaxDetailsForm({ settings, canManage, busy, environmentLocked, errors = {}, onClearField, onSave }: Props) {
  const { t } = useTranslation();
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => {
    setValues(Object.fromEntries([...FIELDS, 'environment'].map((f) => [f, ((settings as unknown as Record<string, string | null>) ?? {})[f] ?? (f === 'environment' ? 'sandbox' : '')])));
  }, [settings]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body: Record<string, string | null> = {};
    for (const f of FIELDS) body[f] = values[f]?.trim() ? values[f].trim() : null;
    if (!environmentLocked) body.environment = values.environment;
    onSave(body as TaxDetails);
  };

  return (
    <form className="grid gap-ds-4 md:grid-cols-2" onSubmit={submit} noValidate>
      {FIELDS.map((field) => (
        <Input
          key={field}
          name={field}
          label={t(`einvoicing.fields.${field}`)}
          hint={field === 'vat_number' ? t('einvoicing.hints.vat_number') : field === 'address_building' ? t('einvoicing.hints.building') : field === 'address_postal' ? t('einvoicing.hints.postal') : undefined}
          dir={LTR.has(field) ? 'ltr' : undefined}
          value={values[field] ?? ''}
          disabled={!canManage}
          error={errors[field]}
          onChange={(e) => {
            setValues((v) => ({ ...v, [field]: e.target.value }));
            onClearField?.(field);
          }}
        />
      ))}
      <Select
        name="environment"
        label={t('einvoicing.fields.environment')}
        hint={environmentLocked ? t('einvoicing.hints.environment_locked') : t('einvoicing.hints.environment')}
        value={values.environment ?? 'sandbox'}
        disabled={!canManage || environmentLocked}
        options={(['sandbox', 'simulation', 'production'] as const).map((e) => ({ value: e, label: t(`einvoicing.environments.${e}`) }))}
        onChange={(e) => setValues((v) => ({ ...v, environment: e.target.value }))}
      />
      {canManage && (
        <div className="flex items-end md:col-span-2">
          <Button type="submit" isLoading={busy}>
            {t('common.save')}
          </Button>
        </div>
      )}
    </form>
  );
}
