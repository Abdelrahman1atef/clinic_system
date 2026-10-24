import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as coverageApi from '../../api/coverage';
import * as insuranceCompaniesApi from '../../api/insurance-companies';
import type { NationalIdType } from '../../api/patients';
import { NATIONAL_ID_TYPES } from './identity';
import { isApiError } from '../../api/client';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { usePermissions } from '../../hooks/usePermissions';
import { parseNumber } from '../intake/intake';
import {
  Alert, Badge, Button, DetailCard, DetailRow, Input, Modal, SegmentedControl, Select, Skeleton, Table, TableBody, TableCell, TableHead,
  TableHeaderCell, TableRow, cn, useToast,
} from '../ui';
import { FILE_TYPES, STATUS_TEXT, companyName, formatDay } from './coverage';

export interface CoverageDialogProps {
  open: boolean;
  onClose: () => void;
  /** 037 (MVP v1.33 §7 rule 13): with the patient's ID — an insurance file asks for the ID here when the patient has none. */
  patient: { id: string; name: string; national_id?: string | null; national_id_type?: NationalIdType | null };
  /** The new current coverage, after a save. */
  onSaved?: (coverage: coverageApi.Coverage) => void;
}

const PERCENT_FIELDS = ['discount_pct', 'copay_pct', 'medication_copay_pct'] as const;
type PercentField = (typeof PERCENT_FIELDS)[number];
const TEXT_FIELDS = ['insurance_class', 'policy_number', 'policy_name', 'member_number'] as const;
type TextField = (typeof TEXT_FIELDS)[number];
/** The data-model limits (server `COVERAGE_TEXT_MAX`). */
const TEXT_MAX: Record<TextField, number> = { insurance_class: 50, policy_number: 60, policy_name: 120, member_number: 60 };

type Typed = { file_type: coverageApi.FileType; insurance_company_id: string; card_expiry: string } & Record<PercentField | TextField, string>;

const BLANK: Typed = {
  file_type: 'cash', discount_pct: '', insurance_company_id: '', insurance_class: '', policy_number: '', policy_name: '', member_number: '',
  card_expiry: '', copay_pct: '', medication_copay_pct: '',
};

const text = (value: string | number | null) => (value === null ? '' : String(value));

/** The form starts from the current coverage; a deactivated company is not offered again (FR-120). */
const typedOf = (coverage: coverageApi.Coverage | null): Typed =>
  coverage
    ? {
        file_type: coverage.file_type,
        discount_pct: text(coverage.discount_pct),
        insurance_company_id: coverage.insurance_company?.is_active ? coverage.insurance_company.id : '',
        insurance_class: text(coverage.insurance_class),
        policy_number: text(coverage.policy_number),
        policy_name: text(coverage.policy_name),
        member_number: text(coverage.member_number),
        card_expiry: text(coverage.card_expiry),
        copay_pct: text(coverage.copay_pct),
        medication_copay_pct: text(coverage.medication_copay_pct),
      }
    : BLANK;

/** The percentages a file type carries. */
const percentFieldsOf = (fileType: coverageApi.FileType): PercentField[] =>
  fileType === 'discount' ? ['discount_pct'] : fileType === 'insurance' ? ['copay_pct', 'medication_copay_pct'] : [];

const orNull = (value: string) => (value.trim() === '' ? null : value.trim());

/** Only the fields of the chosen file type are sent (MVP §7 rule 13; the server drops the others anyway). */
const inputOf = (typed: Typed, numbers: Partial<Record<PercentField, number | null>>): coverageApi.CoverageInput => {
  if (typed.file_type === 'discount') return { file_type: 'discount', discount_pct: numbers.discount_pct ?? null };
  if (typed.file_type === 'cash') return { file_type: 'cash' };
  return {
    file_type: 'insurance',
    insurance_company_id: orNull(typed.insurance_company_id),
    insurance_class: orNull(typed.insurance_class),
    policy_number: orNull(typed.policy_number),
    policy_name: orNull(typed.policy_name),
    member_number: orNull(typed.member_number),
    card_expiry: orNull(typed.card_expiry),
    copay_pct: numbers.copay_pct ?? null,
    medication_copay_pct: numbers.medication_copay_pct ?? null,
  };
};

/**
 * 021 US19 (FR-118–FR-121, contracts/ui.md §11 *Coverage*): the patient's file type — cash, discount or insurance with
 * its card — and the coverages it replaced, with their dates and who recorded them. Users who may update patients
 * record a new current coverage; everyone who reads patients sees the record. An expired card is red and the desk is
 * asked to update it; one expiring within 30 days is flagged.
 */
export function CoverageDialog({ open, onClose, patient, onSaved }: CoverageDialogProps) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const form = useFieldErrors();
  const { can } = usePermissions();
  const canEdit = can('patients', 'update');
  const arabic = i18n.language.startsWith('ar');

  const [history, setHistory] = useState<coverageApi.Coverage[]>([]);
  const [companies, setCompanies] = useState<insuranceCompaniesApi.InsuranceCompany[]>([]);
  const [typed, setTyped] = useState<Typed>(BLANK);
  const [localErrors, setLocalErrors] = useState<Partial<Record<PercentField, string>>>({});
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // 037 (D3): the ID an insurance file needs, asked here when the patient has none (saved on the patient with the coverage).
  const [identity, setIdentity] = useState<{ national_id: string; national_id_type: NationalIdType | '' }>({ national_id: '', national_id_type: '' });
  const [identityErrors, setIdentityErrors] = useState<{ national_id?: string; national_id_type?: string }>({});
  const needsId = typed.file_type === 'insurance' && (!patient.national_id || !patient.national_id_type);
  const { reset } = form;

  // Each opening reads the record afresh and starts the form from the current coverage.
  useEffect(() => {
    if (!open) return;
    let live = true;
    setLoading(true);
    setLoadError(null);
    setLocalErrors({});
    setIdentity({ national_id: patient.national_id ?? '', national_id_type: patient.national_id_type ?? '' });
    setIdentityErrors({});
    reset();
    Promise.all([coverageApi.history(patient.id), canEdit ? insuranceCompaniesApi.list() : Promise.resolve([])])
      .then(([rows, list]) => {
        if (!live) return;
        setHistory(rows);
        setCompanies(list.filter((company) => company.is_active));
        setTyped(typedOf(rows.find((row) => row.is_current) ?? null));
      })
      .catch((err: unknown) => {
        if (live) setLoadError(isApiError(err) ? err.message || t('errors.unexpected') : t('errors.unexpected'));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, patient.id, canEdit, reset, t]);

  const current = history.find((row) => row.is_current) ?? null;
  const set = <K extends keyof Typed>(field: K, value: Typed[K]) => {
    setTyped((prev) => ({ ...prev, [field]: value }));
    form.clearField(field);
    if (field in localErrors) setLocalErrors((prev) => ({ ...prev, [field]: undefined }));
  };
  const errorOf = (field: keyof Typed) => (field in localErrors ? localErrors[field as PercentField] : undefined) ?? form.fieldErrors[field];
  const personName = (p: { name: string; name_ar: string | null }) => (arabic && p.name_ar ? p.name_ar : p.name);
  const day = (date: string) => formatDay(date, arabic);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    form.reset();
    const numbers: Partial<Record<PercentField, number | null>> = {};
    const errors: Partial<Record<PercentField, string>> = {};
    for (const field of percentFieldsOf(typed.file_type)) {
      const value = parseNumber(typed[field]);
      if (value !== null && Number.isNaN(value)) errors[field] = t('coverage.errors.number');
      else numbers[field] = value;
    }
    setLocalErrors(errors);
    const missingId = needsId
      ? {
          ...(identity.national_id.trim() ? {} : { national_id: t('coverage.errors.id_required') }),
          ...(identity.national_id_type ? {} : { national_id_type: t('coverage.errors.id_required') }),
        }
      : {};
    setIdentityErrors(missingId);
    if (Object.keys(errors).length > 0 || Object.keys(missingId).length > 0) return;

    setSaving(true);
    try {
      const input = inputOf(typed, numbers);
      const saved = await coverageApi.save(
        patient.id,
        needsId ? { ...input, national_id: identity.national_id.trim(), national_id_type: identity.national_id_type || null } : input
      );
      toast.show({ variant: 'success', message: t('coverage.saved') });
      onSaved?.(saved);
      onClose();
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const percentInput = (field: PercentField, required = false) => (
    <Input
      name={field}
      label={t(`coverage.fields.${field}`)}
      inputMode="decimal"
      dir="ltr"
      required={required}
      value={typed[field]}
      error={errorOf(field)}
      onChange={(e) => set(field, e.target.value)}
    />
  );

  const textInput = (field: TextField) => (
    <Input name={field} label={t(`coverage.fields.${field}`)} maxLength={TEXT_MAX[field]} value={typed[field]} error={errorOf(field)} onChange={(e) => set(field, e.target.value)} />
  );

  const inactiveCompany = canEdit && current?.file_type === 'insurance' && current.insurance_company && !current.insurance_company.is_active ? current.insurance_company : null;

  const expiryCell = (row: coverageApi.Coverage) =>
    row.card_expiry ? (
      <span className="inline-flex flex-wrap items-center gap-ds-2">
        <span data-testid="coverage-expiry" data-status={row.status} className={cn('tabular-nums', STATUS_TEXT[row.status], row.status === 'expired' && 'font-semibold')}>
          {day(row.card_expiry)}
        </span>
        {row.status !== 'valid' && <Badge variant={row.status === 'expired' ? 'danger' : 'warning'}>{t(`coverage.status.${row.status}`)}</Badge>}
      </span>
    ) : (
      '—'
    );

  const pct = (value: number | null) => (value === null ? '—' : `${value}%`);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('coverage.title')}
      size="lg"
      footer={
        canEdit ? (
          <>
            <Button variant="secondary" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="coverage-form" isLoading={saving} disabled={loading || loadError !== null}>
              {t('common.save')}
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-ds-5">
        <p className="text-md font-semibold text-text">{patient.name}</p>
        {loadError !== null && <Alert variant="error">{loadError}</Alert>}
        {current?.status === 'expired' && current.card_expiry && <Alert variant="error">{t('coverage.expired_alert', { date: day(current.card_expiry) })}</Alert>}
        {current?.status === 'expiring' && current.card_expiry && <Alert variant="warning">{t('coverage.expiring_alert', { date: day(current.card_expiry) })}</Alert>}

        {loading ? (
          <Skeleton variant="block" />
        ) : (
          <>
            {!canEdit && (
              <DetailCard title={t('coverage.current')}>
                <DetailRow label={t('coverage.fields.file_type')} value={t(`coverage.file_type.${current?.file_type ?? 'cash'}`)} />
                {current?.file_type === 'discount' && <DetailRow label={t('coverage.fields.discount_pct')} value={pct(current.discount_pct)} />}
                {current?.file_type === 'insurance' && (
                  <>
                    <DetailRow label={t('coverage.fields.insurance_company_id')} value={companyName(current.insurance_company, arabic) || '—'} />
                    <DetailRow label={t('coverage.fields.insurance_class')} value={current.insurance_class ?? '—'} />
                    <DetailRow label={t('coverage.fields.policy_number')} value={current.policy_number ?? '—'} />
                    <DetailRow label={t('coverage.fields.policy_name')} value={current.policy_name ?? '—'} />
                    <DetailRow label={t('coverage.fields.member_number')} value={current.member_number ?? '—'} />
                    <DetailRow label={t('coverage.fields.card_expiry')} value={expiryCell(current)} />
                    <DetailRow label={t('coverage.fields.copay_pct')} value={pct(current.copay_pct)} />
                    <DetailRow label={t('coverage.fields.medication_copay_pct')} value={pct(current.medication_copay_pct)} />
                  </>
                )}
              </DetailCard>
            )}

            {canEdit && loadError === null && (
              <form id="coverage-form" onSubmit={handleSubmit} noValidate className="flex flex-col gap-ds-4">
                {form.banner && <Alert variant="error">{form.banner}</Alert>}
                <SegmentedControl
                  name="file_type"
                  label={t('coverage.fields.file_type')}
                  options={FILE_TYPES.map((value) => ({ value, label: t(`coverage.file_type.${value}`) }))}
                  value={typed.file_type}
                  onChange={(value) => value && set('file_type', value)}
                  error={form.fieldErrors.file_type}
                />
                {typed.file_type === 'discount' && <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">{percentInput('discount_pct', true)}</div>}
                {typed.file_type === 'insurance' && (
                  <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <Select
                        name="insurance_company_id"
                        label={t('coverage.fields.insurance_company_id')}
                        required
                        placeholder={t('coverage.choose_company')}
                        hint={inactiveCompany ? t('coverage.company_inactive_hint', { name: companyName(inactiveCompany, arabic) }) : companies.length === 0 ? t('coverage.no_companies') : undefined}
                        value={typed.insurance_company_id}
                        error={errorOf('insurance_company_id')}
                        options={companies.map((company) => ({ value: company.id, label: companyName(company, arabic) }))}
                        onChange={(e) => set('insurance_company_id', e.target.value)}
                      />
                    </div>
                    {textInput('insurance_class')}
                    {textInput('member_number')}
                    {textInput('policy_number')}
                    {textInput('policy_name')}
                    <Input
                      type="date"
                      name="card_expiry"
                      dir="ltr"
                      required
                      label={t('coverage.fields.card_expiry')}
                      value={typed.card_expiry}
                      error={errorOf('card_expiry')}
                      onChange={(e) => set('card_expiry', e.target.value)}
                    />
                    <div aria-hidden="true" className="hidden sm:block" />
                    {percentInput('copay_pct')}
                    {percentInput('medication_copay_pct')}
                    {needsId && (
                      <>
                        <Input
                          name="national_id"
                          dir="ltr"
                          required
                          maxLength={50}
                          label={t('patients.identity.national_id')}
                          hint={t('coverage.id_hint')}
                          value={identity.national_id}
                          error={identityErrors.national_id ?? form.fieldErrors.national_id}
                          onChange={(e) => {
                            setIdentity((prev) => ({ ...prev, national_id: e.target.value }));
                            setIdentityErrors((prev) => ({ ...prev, national_id: undefined }));
                          }}
                        />
                        <Select
                          name="national_id_type"
                          required
                          label={t('patients.identity.national_id_type')}
                          placeholder={t('patients.identity.choose_type')}
                          value={identity.national_id_type}
                          error={identityErrors.national_id_type ?? form.fieldErrors.national_id_type}
                          options={NATIONAL_ID_TYPES.map((value) => ({ value, label: t(`patients.identity.types.${value}`) }))}
                          onChange={(e) => {
                            setIdentity((prev) => ({ ...prev, national_id_type: e.target.value as NationalIdType | '' }));
                            setIdentityErrors((prev) => ({ ...prev, national_id_type: undefined }));
                          }}
                        />
                      </>
                    )}
                  </div>
                )}
              </form>
            )}

            <section className="flex flex-col gap-ds-2">
              <h3 className="text-md font-semibold text-text">{t('coverage.history.title')}</h3>
              {history.length === 0 ? (
                <p className="text-sm text-text-secondary">{t('coverage.history.empty')}</p>
              ) : (
                <Table aria-label={t('coverage.history.title')}>
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell>{t('coverage.fields.file_type')}</TableHeaderCell>
                      <TableHeaderCell>{t('coverage.history.company')}</TableHeaderCell>
                      <TableHeaderCell>{t('coverage.fields.card_expiry')}</TableHeaderCell>
                      <TableHeaderCell>{t('coverage.history.period')}</TableHeaderCell>
                      <TableHeaderCell>{t('coverage.history.recorded_by')}</TableHeaderCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {history.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell>
                          <span className="inline-flex flex-wrap items-center gap-ds-2">
                            <span>{t(`coverage.file_type.${row.file_type}`)}</span>
                            {row.file_type === 'discount' && <span className="tabular-nums">{pct(row.discount_pct)}</span>}
                            {row.is_current && <Badge variant="primary">{t('coverage.history.current')}</Badge>}
                          </span>
                        </TableCell>
                        <TableCell>
                          {row.insurance_company ? (
                            <span className="inline-flex flex-wrap items-center gap-ds-2">
                              <span>{companyName(row.insurance_company, arabic)}</span>
                              {!row.insurance_company.is_active && <Badge variant="neutral">{t('coverage.company_deactivated')}</Badge>}
                            </span>
                          ) : (
                            '—'
                          )}
                        </TableCell>
                        <TableCell>{expiryCell(row)}</TableCell>
                        <TableCell>
                          <span className="tabular-nums">
                            {row.valid_to ? `${day(row.valid_from)} – ${day(row.valid_to)}` : t('coverage.history.since', { date: day(row.valid_from) })}
                          </span>
                        </TableCell>
                        <TableCell>{personName(row.recorded_by)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </section>
          </>
        )}
      </div>
    </Modal>
  );
}

export default CoverageDialog;
