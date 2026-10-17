import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil } from 'lucide-react';
import { Alert, Badge, Button, Card, Checkbox, Modal, Select, useToast } from '@clinic/ui';
import * as registryApi from '../../api/registry';
import { ASSIGNABLE_STATUSES, type Assignment, type Specialty } from '../../api/registry';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

const flatten = (rows: Specialty[]): Specialty[] => rows.flatMap((s) => [s, ...flatten(s.children ?? [])]);

/**
 * 028 US11 (contracts/ui.md *Clinic -> Profile*): the clinic's specialties as chips (the primary one marked) and, for operators
 * who may (`tenants:specialties`), *Edit specialties* - choose among the available / partial / beta specialties and one primary.
 * Saving clears the clinic's cached modules, so the Features tab reflects it at once.
 */
export default function SpecialtiesCard({ tenantId, specialties, onChanged }: { tenantId: string; specialties: Assignment[]; onChanged: (next: Assignment[]) => void }) {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Specialty[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [primary, setPrimary] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ar = i18n.language === 'ar';
  const nameOf = (x: { name: string; name_ar: string }) => (ar ? x.name_ar : x.name);

  useEffect(() => {
    if (!open) return;
    setChosen(new Set(specialties.map((s) => s.id)));
    setPrimary(specialties.find((s) => s.is_primary)?.id ?? '');
    setError(null);
    registryApi
      .specialties()
      .then((tree) => setOptions(flatten(tree).filter((s) => ASSIGNABLE_STATUSES.includes(s.status) || specialties.some((a) => a.id === s.id))))
      .catch((err: unknown) => setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' })));
  }, [open, specialties, t]);

  const toggle = (id: string, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(id);
    else next.delete(id);
    setChosen(next);
    if (!next.has(primary)) setPrimary([...next][0] ?? '');
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (chosen.size === 0) return setError(t('registry.tenant.at_least_one'));
    setBusy(true);
    setError(null);
    try {
      const saved = await registryApi.setTenantSpecialties(tenantId, [...chosen].map((id) => ({ specialty_id: id, is_primary: id === (primary || [...chosen][0]) })));
      onChanged(saved);
      setOpen(false);
      toast.show({ variant: 'success', message: t('registry.tenant.saved') });
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Card
        className="mt-ds-5"
        title={t('registry.tenant.title')}
        actions={
          can('tenants:specialties') && (
            <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
              <Pencil className="h-4 w-4" aria-hidden="true" />
              {t('registry.tenant.edit')}
            </Button>
          )
        }
      >
        <div className="flex flex-wrap gap-ds-2" data-testid="tenant-specialties">
          {specialties.length === 0 && <span className="text-md text-text-secondary">{t('registry.tenant.none')}</span>}
          {specialties.map((s) => (
            <Badge key={s.id} variant={s.is_primary ? 'primary' : 'secondary'}>
              {nameOf(s)}
              {s.is_primary && ` · ${t('registry.tenant.primary')}`}
            </Badge>
          ))}
        </div>
      </Card>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        size="sm"
        title={t('registry.tenant.edit_title')}
        footer={
          <>
            <Button variant="secondary" type="button" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="tenant-specialties-form" isLoading={busy}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form id="tenant-specialties-form" onSubmit={submit} className="space-y-ds-4" noValidate>
          {error && <Alert variant="error">{error}</Alert>}
          <p className="text-md text-text-secondary">{t('registry.tenant.explain')}</p>
          <div className="space-y-ds-2">
            {options.map((s) => (
              <Checkbox
                key={s.id}
                name={`specialty_${s.slug}`}
                label={
                  <span>
                    {nameOf(s)} <span className="text-sm text-text-secondary">{t(`registry.statuses.${s.status}`)}</span>
                  </span>
                }
                checked={chosen.has(s.id)}
                onChange={(e) => toggle(s.id, e.target.checked)}
              />
            ))}
          </div>
          <Select
            name="primary"
            label={t('registry.tenant.primary_label')}
            value={primary}
            options={options.filter((s) => chosen.has(s.id)).map((s) => ({ value: s.id, label: nameOf(s) }))}
            onChange={(e) => setPrimary(e.target.value)}
          />
        </form>
      </Modal>
    </>
  );
}
