import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Inbox, Plus, Umbrella } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFieldErrors } from '../hooks/useFieldErrors';
import * as insuranceCompaniesApi from '../api/insurance-companies';
import { isApiError } from '../api/client';
import {
  Alert, Badge, Button, Input, Modal, PageHeader, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead,
  TableHeaderCell, TableRow, Toggle, useToast,
} from '../components/ui';
import { NotInPlanNotice } from '../components/plan/NotInPlanNotice';

const COLUMNS = 4;
/** MVP v1.16 §7 `InsuranceCompany`: both names at most 150 characters. */
const NAME_MAX = 150;

interface FormState {
  name: string;
  name_ar: string;
}

const emptyForm: FormState = { name: '', name_ar: '' };

/**
 * 021 US19 (FR-120, contracts/ui.md §11 *Insurance companies admin*): the organisation's insurance companies in
 * English and Arabic, for Insurance Companies Write (Owner, Admin, Accountant). A company is deactivated from its row,
 * never deleted; a deactivated one is no longer offered for new coverages, while existing coverages keep it.
 */
export default function AdminInsuranceCompanies() {
  const { t } = useTranslation();
  const toast = useToast();
  const [companies, setCompanies] = useState<insuranceCompaniesApi.InsuranceCompany[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<insuranceCompaniesApi.InsuranceCompany | 'new' | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState<string | null>(null);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setCompanies(await insuranceCompaniesApi.list(true));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const openNew = () => {
    reset();
    setForm(emptyForm);
    setEditing('new');
  };
  const openEdit = (company: insuranceCompaniesApi.InsuranceCompany) => {
    reset();
    setForm({ name: company.name, name_ar: company.name_ar ?? '' });
    setEditing(company);
  };
  const closeDialog = () => setEditing(null);

  const set = (field: keyof FormState, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    clearField(field);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    reset();
    const input = { name: form.name.trim(), name_ar: form.name_ar.trim() || null };
    try {
      if (editing === 'new') await insuranceCompaniesApi.create(input.name_ar ? input : { name: input.name });
      else await insuranceCompaniesApi.update(editing.id, input);
      toast.show({ variant: 'success', message: t('insuranceCompanies.saved') });
      setEditing(null);
      await load();
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (company: insuranceCompaniesApi.InsuranceCompany, is_active: boolean) => {
    setToggling(company.id);
    try {
      const updated = await insuranceCompaniesApi.update(company.id, { is_active });
      setCompanies((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setToggling(null);
    }
  };

  const activeCount = companies.filter((c) => c.is_active).length;

  return (
    <div>
      <PageHeader
        title={t('insuranceCompanies.title')}
        icon={<Umbrella />}
        subtitle={t('insuranceCompanies.total', { count: companies.length, active: activeCount })}
        actions={
          <Button onClick={openNew}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('insuranceCompanies.add')}
          </Button>
        }
      />

      <NotInPlanNotice module="core.billing.insurance" className="mb-ds-4" />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      <Alert variant="info" className="mb-ds-4">
        {t('insuranceCompanies.hint')}
      </Alert>

      <TableCard>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('insuranceCompanies.name_en')}</TableHeaderCell>
              <TableHeaderCell>{t('insuranceCompanies.name_ar')}</TableHeaderCell>
              <TableHeaderCell>{t('common.status')}</TableHeaderCell>
              <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && companies.length === 0 ? (
              <TableRow>
                <TableCell colSpan={COLUMNS}>
                  <Skeleton />
                </TableCell>
              </TableRow>
            ) : companies.length === 0 ? (
              <TableEmpty message={t('insuranceCompanies.empty')} colSpan={COLUMNS} icon={<Inbox />} />
            ) : (
              companies.map((company) => (
                <TableRow openOnClick key={company.id}>
                  <TableCell>{company.name}</TableCell>
                  <TableCell>{company.name_ar ? <span dir="rtl">{company.name_ar}</span> : '—'}</TableCell>
                  <TableCell>
                    <span className="inline-flex flex-wrap items-center gap-ds-3">
                      <Toggle
                        name={`active-${company.id}`}
                        aria-label={t('insuranceCompanies.active_for', { name: company.name })}
                        checked={company.is_active}
                        disabled={toggling === company.id}
                        onChange={(next) => void toggleActive(company, next)}
                      />
                      <Badge variant={company.is_active ? 'success' : 'neutral'}>
                        {company.is_active ? t('insuranceCompanies.active') : t('insuranceCompanies.inactive')}
                      </Badge>
                    </span>
                  </TableCell>
                  <TableCell>
                    <TableActions>
                      <Button data-row-details size="sm" variant="ghost" onClick={() => openEdit(company)}>
                        {t('common.edit')}
                      </Button>
                    </TableActions>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableCard>

      <Modal
        open={editing !== null}
        onClose={closeDialog}
        title={editing === 'new' ? t('insuranceCompanies.add') : t('insuranceCompanies.edit')}
        footer={
          <>
            <Button variant="secondary" onClick={closeDialog}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="insurance-company-form" isLoading={saving}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form id="insurance-company-form" onSubmit={handleSubmit} noValidate className="flex flex-col gap-ds-4">
          {banner && <Alert variant="error">{banner}</Alert>}
          <Input
            name="name"
            label={t('insuranceCompanies.name_en')}
            required
            maxLength={NAME_MAX}
            value={form.name}
            error={fieldErrors.name}
            onChange={(e) => set('name', e.target.value)}
          />
          <Input
            name="name_ar"
            label={t('insuranceCompanies.name_ar')}
            dir="rtl"
            maxLength={NAME_MAX}
            value={form.name_ar}
            error={fieldErrors.name_ar}
            onChange={(e) => set('name_ar', e.target.value)}
          />
        </form>
      </Modal>
    </div>
  );
}
