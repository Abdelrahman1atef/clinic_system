import { useCallback, useEffect, useState } from 'react';
import { Gauge } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as planApi from '../api/plan';
import { isApiError } from '../api/client';
import { contactLine, formatLimitValue, limitState, type LimitState } from '../components/plan/limits';
import { ModuleStore } from '../components/plan/ModuleStore';
import { Alert, Badge, Card, PageHeader, ProgressBar, Skeleton, type BadgeVariant } from '../components/ui';
import { dateLocale } from '../utils/date';

const STATE_BADGE: Record<Exclude<LimitState, 'ok'>, BadgeVariant> = { near: 'warning', reached: 'danger' };

/**
 * 028 US4 (MVP v1.23 §25 P38, FR-022, contracts/ui.md *Plan and usage*): what the clinic's plan includes and how much of it
 * is used — the plan and its trial, every module (included, read-only or not included), each limit as a bar that turns
 * *near* at 80 % and *reached* at 100 %, the raised limits the operator granted, and where to ask for more. Plan Read
 * (Owner, Admin).
 */
export default function PlanUsage() {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<planApi.PlanUsage | null>(null);
  const [store, setStore] = useState<planApi.StoreEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await planApi.get());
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

  // 079 WP-24 T140-01: the store is a second read, and it stays optional. A client newer than its server would 404 on this route, and the plan, its
  // limits and its modules are the page a clinic signed in for - so a store that cannot be read leaves the section out rather than blanking the page.
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const entries = await planApi.store();
        if (live) setStore(entries ?? []);
      } catch {
        if (live) setStore(null);
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const ar = i18n.language === 'ar';
  const dateOf = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language));
  const valueOf = (key: planApi.LimitKey, value: number | null) => (value === null ? t('planUsage.unlimited') : formatLimitValue(key, value));

  const included = data?.modules.filter((m) => m.entitled) ?? [];
  const readOnly = data?.modules.filter((m) => !m.entitled && m.read_only) ?? [];
  const excluded = data?.modules.filter((m) => !m.entitled && !m.read_only) ?? [];
  const contact = contactLine(data?.upgrade_hint);

  return (
    <div>
      <PageHeader title={t('planUsage.title')} icon={<Gauge />} subtitle={t('planUsage.subtitle')} />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      {loading && !data ? (
        <Skeleton />
      ) : data ? (
        <div className="flex flex-col gap-ds-6">
          <Card title={t('planUsage.plan')}>
            <p className="text-lg font-semibold text-text">{ar ? data.plan.name_ar : data.plan.name}</p>
            {data.trial_days_left !== null && (
              <Alert variant="info" className="mt-ds-3">
                {t('planUsage.trial', { count: data.trial_days_left })}
              </Alert>
            )}
          </Card>

          <Card title={t('planUsage.limits')}>
            <ul className="flex flex-col gap-ds-5">
              {data.limits.map((limit) => {
                const state = limitState(limit.used, limit.allowed);
                return (
                  <li key={limit.key} data-testid={`limit-${limit.key}`}>
                    <div className="mb-ds-1 flex flex-wrap items-center justify-between gap-ds-2">
                      <span className="font-medium text-text">{t(`planUsage.limit_names.${limit.key}`)}</span>
                      {state !== 'ok' && <Badge variant={STATE_BADGE[state]}>{t(`planUsage.state_${state}`)}</Badge>}
                    </div>
                    {limit.allowed === null ? (
                      <p className="text-sm text-text-secondary">{t('planUsage.used_unlimited', { used: formatLimitValue(limit.key, limit.used) })}</p>
                    ) : (
                      <ProgressBar
                        value={limit.used}
                        max={Math.max(limit.allowed, 1)}
                        tone={state === 'reached' ? 'danger' : state === 'near' ? 'warning' : 'primary'}
                        label={t('planUsage.used_of', { used: formatLimitValue(limit.key, limit.used), allowed: formatLimitValue(limit.key, limit.allowed) })}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
            {data.overrides.length > 0 && (
              <div className="mt-ds-5 border-t border-border pt-ds-4">
                <h3 className="mb-ds-2 text-md font-semibold text-text">{t('planUsage.overrides')}</h3>
                <ul className="flex flex-col gap-ds-1 text-sm text-text-secondary">
                  {data.overrides.map((o) => (
                    <li key={o.limit_key}>
                      {t('planUsage.override_line', { limit: t(`planUsage.limit_names.${o.limit_key}`), value: valueOf(o.limit_key, o.value), date: dateOf(o.ends_at) })}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>

          <Card title={t('planUsage.modules')}>
            <div className="flex flex-col gap-ds-5">
              <ModuleGroup title={t('planUsage.modules_included')} variant="success" modules={included} />
              <ModuleGroup title={t('planUsage.modules_read_only')} variant="warning" modules={readOnly} />
              <ModuleGroup title={t('planUsage.modules_excluded')} variant="neutral" modules={excluded} />
            </div>
          </Card>

          {store && store.length > 0 && (
            <Card title={t('planStore.title')}>
              <ModuleStore entries={store} />
            </Card>
          )}

          <Card title={t('planUsage.change_plan')}>
            {contact ? <p className="text-text">{t('planUsage.contact', { contact })}</p> : <p className="text-text-secondary">{t('planUsage.contact_none')}</p>}
          </Card>
        </div>
      ) : null}
    </div>
  );
}

function ModuleGroup({ title, variant, modules }: { title: string; variant: BadgeVariant; modules: planApi.PlanModule[] }) {
  if (modules.length === 0) return null;
  return (
    <section>
      <h3 className="mb-ds-2 text-md font-semibold text-text">{title}</h3>
      <ul className="flex flex-wrap gap-ds-2">
        {modules.map((m) => (
          <li key={m.key}>
            <Badge variant={variant}>{m.name}</Badge>
          </li>
        ))}
      </ul>
    </section>
  );
}
