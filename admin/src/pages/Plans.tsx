import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Plus, RotateCcw, Archive, Trash2 } from 'lucide-react';
import { Alert, Badge, Button, Modal, PageHeader, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, useToast } from '@clinic/ui';
import * as plansApi from '../api/plans';
import { LIMIT_KEYS, type ModuleInfo, type Plan } from '../api/plans';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import PlanEditor from '../components/plans/PlanEditor';

type Pending = { kind: 'retire' | 'unretire' | 'delete'; plan: Plan };

/**
 * 028 US3 (contracts/ui.md *Plans*): the plan catalogue — code, names, prices (with the *placeholder* badge), limits,
 * how many modules, public, status and how many clinics use each. *New plan* and *Edit* open the drawer; *Retire*, *Restore*
 * and *Delete* ask for a confirmation (and the authenticator code, which the API requests). Everyone may read; only owners
 * write — the buttons hide for the others and the API refuses regardless.
 */
export default function Plans() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { can } = useAuth();
  const canWrite = can('plans:write');
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [modules, setModules] = useState<ModuleInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Plan | 'new' | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, mods] = await Promise.all([plansApi.list(), plansApi.modules()]);
      setPlans(list);
      setModules(mods);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const number = new Intl.NumberFormat(i18n.language);
  const limitText = (plan: Plan) =>
    LIMIT_KEYS.map((key) => `${t(`limits.${key}`)}: ${plan.limits[key] === null || plan.limits[key] === undefined ? t('plans.unlimited') : number.format(plan.limits[key] as number)}`).join(' · ');
  const money = (value: number, currency: string) => `${number.format(value)} ${currency}`;

  const confirm = async () => {
    if (!pending) return;
    const { kind, plan } = pending;
    setBusy(true);
    setConfirmError(null);
    try {
      if (kind === 'delete') await plansApi.remove(plan.id);
      else if (kind === 'retire') await plansApi.retire(plan.id);
      else await plansApi.unretire(plan.id);
      toast.show({ variant: 'success', message: t(`plans.done.${kind}`) });
      setPending(null);
      await load();
    } catch (err) {
      setConfirmError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title={t('plans.title')}
        subtitle={t('plans.subtitle')}
        actions={
          canWrite && (
            <Button onClick={() => setEditing('new')}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('plans.new')}
            </Button>
          )
        }
      />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      {!plans && !error && <Skeleton variant="block" className="h-64" />}
      {plans && (
        <TableCard title={t('plans.table_title')}>
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('plans.code')}</TableHeaderCell>
                <TableHeaderCell>{t('plans.names')}</TableHeaderCell>
                <TableHeaderCell>{t('plans.prices')}</TableHeaderCell>
                <TableHeaderCell>{t('plans.limits')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('plans.modules')}</TableHeaderCell>
                <TableHeaderCell>{t('plans.public')}</TableHeaderCell>
                <TableHeaderCell>{t('plans.status')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('plans.clinics')}</TableHeaderCell>
                {canWrite && <TableHeaderCell align="end">{t('plans.actions')}</TableHeaderCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {plans.length === 0 && <TableEmpty colSpan={canWrite ? 9 : 8} message={t('plans.empty')} />}
              {plans.map((plan) => (
                <TableRow openOnClick key={plan.id} data-testid={`plan-${plan.code}`}>
                  <TableCell>
                    <span dir="ltr" className="font-data text-sm">{plan.code}</span>
                  </TableCell>
                  <TableCell>
                    <div>{plan.name}</div>
                    <div className="text-sm text-text-secondary">{plan.name_ar}</div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-ds-2">
                      <span dir="ltr">{money(plan.price_monthly, plan.currency)} {t('plans.per_month')}</span>
                      <Badge variant="warning">{t('plans.placeholder')}</Badge>
                    </div>
                    <div dir="ltr" className="text-sm text-text-secondary">{money(plan.price_yearly, plan.currency)} {t('plans.per_year')}</div>
                  </TableCell>
                  <TableCell className="max-w-72 text-sm text-text-secondary">{limitText(plan)}</TableCell>
                  <TableCell align="end">{number.format(plan.module_keys.length)}</TableCell>
                  <TableCell>{plan.is_public ? t('plans.yes') : t('plans.no')}</TableCell>
                  <TableCell>
                    <Badge variant={plan.status === 'active' ? 'success' : 'secondary'}>{t(`plans.statuses.${plan.status}`)}</Badge>
                  </TableCell>
                  <TableCell align="end">{number.format(plan.tenants_count ?? 0)}</TableCell>
                  {canWrite && (
                    <TableCell align="end">
                      <TableActions>
                        <Button data-row-details size="sm" variant="secondary" onClick={() => setEditing(plan)}>
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                          {t('plans.edit')}
                        </Button>
                        {plan.status === 'active' ? (
                          <Button size="sm" variant="secondary" onClick={() => setPending({ kind: 'retire', plan })}>
                            <Archive className="h-4 w-4" aria-hidden="true" />
                            {t('plans.retire')}
                          </Button>
                        ) : (
                          <Button size="sm" variant="secondary" onClick={() => setPending({ kind: 'unretire', plan })}>
                            <RotateCcw className="h-4 w-4" aria-hidden="true" />
                            {t('plans.unretire')}
                          </Button>
                        )}
                        {(plan.tenants_count ?? 0) === 0 && (
                          <Button size="sm" variant="danger" onClick={() => setPending({ kind: 'delete', plan })}>
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                            {t('plans.delete')}
                          </Button>
                        )}
                      </TableActions>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      )}

      <PlanEditor
        open={editing !== null}
        plan={editing === 'new' ? null : editing}
        modules={modules}
        onClose={() => setEditing(null)}
        onSaved={() => {
          toast.show({ variant: 'success', message: t(editing === 'new' ? 'plans.done.create' : 'plans.done.update') });
          void load();
        }}
      />

      <Modal
        open={pending !== null}
        onClose={() => !busy && setPending(null)}
        title={pending ? t(`plans.confirm.${pending.kind}_title`, { name: pending.plan.name }) : ''}
        size="sm"
        footer={
          <>
            <Button variant="secondary" type="button" onClick={() => setPending(null)} disabled={busy}>
              {t('common.cancel')}
            </Button>
            <Button variant={pending?.kind === 'delete' ? 'danger' : 'primary'} type="button" isLoading={busy} onClick={() => void confirm()}>
              {pending ? t(`plans.${pending.kind}`) : ''}
            </Button>
          </>
        }
      >
        {confirmError && <Alert variant="error" className="mb-ds-3">{confirmError}</Alert>}
        <p className="text-md text-text-secondary">{pending ? t(`plans.confirm.${pending.kind}_explain`) : ''}</p>
      </Modal>
    </>
  );
}
