import { systemReasonText } from '../utils/systemReason';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Ban, CalendarPlus, CheckCircle2, Lock, PauseCircle, PlayCircle, ShieldOff } from 'lucide-react';
import {
  Alert, Badge, Button, Card, DetailCard, DetailRow, PageHeader, Skeleton, TabPanel, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell,
  TableRow, Tabs, useToast, type TabItem,
} from '@clinic/ui';
import * as tenantsApi from '../api/tenants';
import type { BranchRow, LifecycleAction, StaffMember, StatusChange, TenantDetail, UsageRow } from '../api/tenants';
import type { AuditEntry } from '../api/audit';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import StatusBadge from '../components/StatusBadge';
import UsageChart from '../components/UsageChart';
import ReasonDialog from '../components/ReasonDialog';
import TenantChannels from '../components/TenantChannels';
import FeaturesTab from '../components/tenant/FeaturesTab';
import SupportTab from '../components/tenant/SupportTab';
import SubscriptionTab from '../components/tenant/SubscriptionTab';
import DataTab from '../components/tenant/DataTab';
import PlanLimitsTab from '../components/tenant/PlanLimitsTab';
import SpecialtiesCard from '../components/tenant/SpecialtiesCard';
import { ActivateDialog, ExtendTrialDialog } from '../components/tenant/TrialDialogs';
import { dateLocale } from '@clinic/ui/date-locale';

type TabId = 'profile' | 'staff' | 'branches' | 'plan' | 'subscription' | 'data' | 'features' | 'support' | 'usage' | 'channels' | 'audit';

/**
 * Runs a loader when its tab is first shown and keeps the result; a new loader (the reload key changed) fetches again. A
 * failure shows a banner on that tab only.
 */
function useTabData<T>(enabled: boolean, load: () => Promise<T>) {
  const [loaded, setLoaded] = useState<{ source: () => Promise<T>; data: T } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { t } = useTranslation();
  const fresh = loaded !== null && loaded.source === load;
  useEffect(() => {
    if (!enabled || fresh) return;
    let cancelled = false;
    load()
      .then((result) => {
        if (!cancelled) setLoaded({ source: load, data: result });
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, fresh, load, t]);
  return { data: loaded ? loaded.data : null, error };
}

/**
 * One clinic (contracts/ui.md): the header (name, status) and tabs — Profile with the status history, Staff, Branches,
 * Usage and Audit. Status, staff and usage are two clicks from the overview (SC-003). Metadata and counts only.
 */
export default function Tenant() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [tenant, setTenant] = useState<TenantDetail | null>(null);
  const [action, setAction] = useState<LifecycleAction | null>(null);
  const [trialDialog, setTrialDialog] = useState<'extend' | 'activate' | null>(null);
  // 028 (FR-035): clearing a clinic user's second factor (a reason, then the step-up code the API asks for).
  const [factorReset, setFactorReset] = useState<StaffMember | null>(null);
  const [staffVersion, setStaffVersion] = useState(0);
  // Bumped after a status change so the history reloads (the tab data is otherwise fetched once).
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const requested = params.get('tab') as TabId | null;
  const tabs: TabItem<TabId>[] = [
    { id: 'profile', label: t('tenant.tabs.profile') },
    { id: 'staff', label: t('tenant.tabs.staff') },
    { id: 'branches', label: t('tenant.tabs.branches') },
    { id: 'plan', label: t('tenant.tabs.plan') },
    ...(can('billing:read') ? [{ id: 'subscription' as const, label: t('tenant.tabs.subscription') }] : []),
    // 034 (§25 part 4): exports, the deletion, domains and data requests — every operator reads, owners act.
    { id: 'data', label: t('tenant.tabs.data') },
    { id: 'features', label: t('tenant.tabs.features') },
    ...(can('support:read_only') ? [{ id: 'support' as const, label: t('tenant.tabs.support') }] : []),
    { id: 'usage', label: t('tenant.tabs.usage') },
    { id: 'channels', label: t('tenant.tabs.channels') },
    ...(can('audit:read') ? [{ id: 'audit' as const, label: t('tenant.tabs.audit') }] : []),
  ];
  const tab: TabId = tabs.some((item) => item.id === requested) ? (requested as TabId) : 'profile';

  useEffect(() => {
    let cancelled = false;
    tenantsApi
      .detail(id)
      .then((result) => {
        if (!cancelled) setTenant(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
      });
    return () => {
      cancelled = true;
    };
  }, [id, t]);

  const history = useTabData<StatusChange[]>(tab === 'profile', useCallback(() => tenantsApi.statusHistory(id), [id, version]));
  const staff = useTabData<{ by_role: Record<string, number>; items: StaffMember[] }>(tab === 'staff', useCallback(() => tenantsApi.staff(id), [id, staffVersion]));
  const branches = useTabData<BranchRow[]>(tab === 'branches', useCallback(() => tenantsApi.branches(id), [id]));
  const usage = useTabData<UsageRow[]>(tab === 'usage', useCallback(() => tenantsApi.usage(id), [id]));
  const audit = useTabData<AuditEntry[]>(tab === 'audit', useCallback(async () => (await tenantsApi.audit(id)).items, [id]));

  const number = new Intl.NumberFormat(i18n.language);
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(dateLocale(i18n.language)) : t('tenants.never'));

  if (error) {
    return (
      <>
        <Alert variant="error">{error}</Alert>
        <Link to="/tenants" className="mt-ds-4 inline-flex items-center gap-ds-1 text-primary hover:underline">
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
          {t('tenant.back')}
        </Link>
      </>
    );
  }
  if (!tenant) return <Skeleton className="h-32 w-full" />;

  const name = i18n.language === 'ar' && tenant.name_ar ? tenant.name_ar : tenant.name;
  // What the role may do from this status (the API decides; this only hides what it would refuse).
  const offered: LifecycleAction[] = [
    ...(['trialing', 'active', 'past_due'].includes(tenant.status) && can('tenants:suspend') ? (['suspend'] as const) : []),
    ...(tenant.status === 'suspended' && can('tenants:suspend') ? (['reactivate'] as const) : []),
    ...(tenant.status === 'cancelled' && can('tenants:cancel') ? (['reactivate'] as const) : []),
    ...(tenant.status !== 'cancelled' && tenant.status !== 'deleted' && can('tenants:cancel') ? (['cancel'] as const) : []),
  ];
  // 028 (P42-P43): extend / activate apply to a trial in any of its states, but never lift an operator's suspension.
  const inTrial = tenant.status === 'trialing' || tenant.status === 'past_due' || (tenant.status === 'suspended' && tenant.status_cause === 'trial_ended');
  const trialEnd = tenant.trial_ends_at && tenant.status === 'trialing' ? new Date(tenant.trial_ends_at).toLocaleDateString(dateLocale(i18n.language)) : null;
  const setHistoryReload = () => setVersion((v) => v + 1);
  const bytes = (value: number) => (value >= 1_048_576 ? `${number.format(Math.round(value / 1_048_576))} MB` : `${number.format(Math.round(value / 1024))} KB`);

  return (
    <>
      <Link to="/tenants" className="mb-ds-3 inline-flex items-center gap-ds-1 text-sm text-primary hover:underline">
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
        {t('tenant.back')}
      </Link>
      <PageHeader
        title={name}
        subtitle={[tenant.slug, tenant.plan ? (i18n.language === 'ar' ? tenant.plan.name_ar : tenant.plan.name) : null, trialEnd ? t('trial.ends_on', { date: trialEnd }) : null].filter(Boolean).join(' · ')}
        actions={
          <>
            <StatusBadge status={tenant.status} />
            {inTrial && can('tenants:trial') && (
              <Button variant="secondary" size="sm" onClick={() => setTrialDialog('extend')}>
                <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                {t('trial.extend')}
              </Button>
            )}
            {inTrial && can('tenants:activate') && (
              <Button variant="secondary" size="sm" onClick={() => setTrialDialog('activate')}>
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                {t('trial.activate')}
              </Button>
            )}
            {offered.map((item) => (
              <Button key={item} variant={item === 'cancel' ? 'danger' : 'secondary'} size="sm" onClick={() => setAction(item)}>
                {item === 'suspend' ? <PauseCircle className="h-4 w-4" aria-hidden="true" /> : item === 'reactivate' ? <PlayCircle className="h-4 w-4" aria-hidden="true" /> : <Ban className="h-4 w-4" aria-hidden="true" />}
                {t(`tenant.actions.${item}`)}
              </Button>
            ))}
          </>
        }
      />
      <ExtendTrialDialog
        tenant={tenant}
        open={trialDialog === 'extend'}
        onClose={() => setTrialDialog(null)}
        onDone={(updated) => {
          setTenant(updated);
          setHistoryReload();
        }}
      />
      <ActivateDialog
        tenant={tenant}
        open={trialDialog === 'activate'}
        onClose={() => setTrialDialog(null)}
        onDone={(updated) => {
          setTenant(updated);
          setHistoryReload();
        }}
      />
      <ReasonDialog
        open={action !== null}
        title={action ? t(`tenant.actions.${action}_title`, { name }) : ''}
        explain={action ? t(`tenant.actions.${action}_explain`) : ''}
        confirmLabel={action ? t(`tenant.actions.${action}`) : ''}
        danger={action === 'cancel'}
        onClose={() => setAction(null)}
        onConfirm={async (reason) => {
          const updated = await tenantsApi.changeStatus(id, action as LifecycleAction, reason);
          setTenant(updated);
          setHistoryReload();
          toast.show({ variant: 'success', message: t('tenant.actions.done') });
        }}
      />
      <Tabs id="tenant" label={t('tenant.tabs.label')} items={tabs} value={tab} onChange={(next) => setParams({ tab: next }, { replace: true })} className="mb-ds-5" />

      <TabPanel tabsId="tenant" id="profile" active={tab === 'profile'}>
        <DetailCard title={t('tenant.profile')}>
          <DetailRow label={t('tenant.name_en')} value={tenant.name} />
          <DetailRow label={t('tenant.name_ar')} value={tenant.name_ar ?? t('tenants.never')} />
          <DetailRow label={t('tenants.type')} value={t(`types.${tenant.type}`)} />
          <DetailRow label={t('tenants.country')} value={tenant.country} />
          <DetailRow label={t('tenant.email')} value={<span dir="ltr">{tenant.email ?? t('tenants.never')}</span>} />
          <DetailRow label={t('tenant.phone')} value={<span dir="ltr">{tenant.phone ?? t('tenants.never')}</span>} />
          <DetailRow label={t('tenant.currency')} value={tenant.currency ?? t('tenants.never')} />
          <DetailRow label={t('tenant.timezone')} value={<span dir="ltr">{tenant.timezone ?? t('tenants.never')}</span>} />
          <DetailRow label={t('tenant.plan')} value={tenant.plan?.name ?? t('tenants.never')} />
          <DetailRow label={t('tenant.status_changed')} value={when(tenant.status_changed_at)} />
          <DetailRow
            label={t('tenant.owners')}
            full
            value={
              tenant.owners.length === 0
                ? t('tenants.never')
                : tenant.owners.map((o) => (
                    <div key={o.email}>
                      {o.name} <span dir="ltr" className="text-text-secondary">{o.email}</span>
                    </div>
                  ))
            }
          />
        </DetailCard>
        <SpecialtiesCard tenantId={id} specialties={tenant.specialties ?? []} onChanged={(next) => setTenant((current) => (current ? { ...current, specialties: next } : current))} />
        <TableCard title={t('tenant.status_history')} className="mt-ds-5">
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('tenant.when')}</TableHeaderCell>
                <TableHeaderCell>{t('tenant.change')}</TableHeaderCell>
                <TableHeaderCell>{t('tenant.reason')}</TableHeaderCell>
                <TableHeaderCell>{t('tenant.by')}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {history.data?.length === 0 && <TableEmpty colSpan={4} message={t('tenant.no_history')} />}
              {history.data?.map((change, index) => (
                <TableRow key={`${change.created_at}-${index}`}>
                  <TableCell className="whitespace-nowrap text-text-secondary">{when(change.created_at)}</TableCell>
                  <TableCell>
                    {change.from_status ? <StatusBadge status={change.from_status} /> : <span className="text-text-faint">—</span>} →{' '}
                    <StatusBadge status={change.to_status} />
                  </TableCell>
                  <TableCell>{systemReasonText(change.reason, change.admin !== null, t)}</TableCell>
                  <TableCell>{change.admin?.name ?? t('tenant.system')}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
        {history.error && <Alert variant="error" className="mt-ds-4">{history.error}</Alert>}
      </TabPanel>

      <TabPanel tabsId="tenant" id="staff" active={tab === 'staff'}>
        {staff.error && <Alert variant="error" className="mb-ds-4">{staff.error}</Alert>}
        {staff.data && (
          <>
            <Card className="mb-ds-5">
              <div className="flex flex-wrap gap-ds-3">
                {Object.entries(staff.data.by_role).map(([slug, count]) => (
                  <Badge key={slug} variant="secondary">
                    {t(`tenant.roles.${slug}`, { defaultValue: slug })}: {number.format(count)}
                  </Badge>
                ))}
              </div>
            </Card>
            <TableCard title={t('tenant.tabs.staff')}>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>{t('admins.name')}</TableHeaderCell>
                    <TableHeaderCell>{t('admins.email')}</TableHeaderCell>
                    <TableHeaderCell>{t('tenant.roles_column')}</TableHeaderCell>
                    <TableHeaderCell>{t('admins.status')}</TableHeaderCell>
                    <TableHeaderCell>{t('admins.last_sign_in')}</TableHeaderCell>
                    <TableHeaderCell>{t('tenant.factor')}</TableHeaderCell>
                    {can('staff:factor_reset') && <TableHeaderCell align="end">{t('admins.actions')}</TableHeaderCell>}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {staff.data.items.map((member) => (
                    <TableRow key={member.id}>
                      <TableCell>{member.name}</TableCell>
                      <TableCell>
                        <span dir="ltr">{member.email}</span>
                      </TableCell>
                      <TableCell>{member.roles.map((slug) => t(`tenant.roles.${slug}`, { defaultValue: slug })).join(', ')}</TableCell>
                      <TableCell>
                        <span className="inline-flex items-center gap-ds-2">
                          <Badge variant={member.status === 'active' ? 'success' : 'secondary'}>{t(`tenant.user_statuses.${member.status}`, { defaultValue: member.status })}</Badge>
                          {member.locked && (
                            <Badge variant="warning">
                              <Lock className="me-1 inline h-3 w-3" aria-hidden="true" />
                              {t('tenant.locked')}
                            </Badge>
                          )}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-text-secondary">{when(member.last_login_at)}</TableCell>
                      <TableCell>
                        <Badge variant={member.factor === 'on' ? 'success' : member.factor === 'required' ? 'warning' : 'secondary'}>{t(`tenant.factor_states.${member.factor ?? 'off'}`)}</Badge>
                      </TableCell>
                      {can('staff:factor_reset') && (
                        <TableCell align="end">
                          {member.factor === 'on' && (
                            <Button variant="ghost" size="sm" onClick={() => setFactorReset(member)} aria-label={`${t('tenant.reset_factor')}: ${member.name}`}>
                              <ShieldOff className="h-4 w-4" aria-hidden="true" />
                              {t('tenant.reset_factor')}
                            </Button>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          </>
        )}
      </TabPanel>

      <TabPanel tabsId="tenant" id="branches" active={tab === 'branches'}>
        {branches.error && <Alert variant="error" className="mb-ds-4">{branches.error}</Alert>}
        <TableCard title={t('tenant.tabs.branches')}>
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('admins.name')}</TableHeaderCell>
                <TableHeaderCell>{t('tenant.code')}</TableHeaderCell>
                <TableHeaderCell>{t('tenants.country')}</TableHeaderCell>
                <TableHeaderCell>{t('admins.status')}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {branches.data?.map((branch) => (
                <TableRow key={branch.id}>
                  <TableCell>
                    {i18n.language === 'ar' && branch.name_ar ? branch.name_ar : branch.name}
                    {branch.is_main && <Badge variant="primary" className="ms-ds-2">{t('tenant.main_branch')}</Badge>}
                  </TableCell>
                  <TableCell>
                    <span dir="ltr">{branch.code}</span>
                  </TableCell>
                  <TableCell>{branch.country}</TableCell>
                  <TableCell>
                    <Badge variant={branch.status === 'active' ? 'success' : 'secondary'}>{t(`tenant.user_statuses.${branch.status}`, { defaultValue: branch.status })}</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      </TabPanel>

      <TabPanel tabsId="tenant" id="plan" active={tab === 'plan'}>
        {tab === 'plan' && (
          <PlanLimitsTab
            tenant={tenant}
            onChanged={() => {
              void tenantsApi.detail(id).then(setTenant);
            }}
          />
        )}
      </TabPanel>

      <TabPanel tabsId="tenant" id="subscription" active={tab === 'subscription'}>
        {tab === 'subscription' && <SubscriptionTab tenantId={id} />}
      </TabPanel>

      <TabPanel tabsId="tenant" id="data" active={tab === 'data'}>
        {tab === 'data' && <DataTab tenantId={id} />}
      </TabPanel>

      <TabPanel tabsId="tenant" id="features" active={tab === 'features'}>
        {tab === 'features' && <FeaturesTab tenantId={id} />}
      </TabPanel>

      <TabPanel tabsId="tenant" id="support" active={tab === 'support'}>
        {tab === 'support' && <SupportTab tenant={tenant} />}
      </TabPanel>

      <TabPanel tabsId="tenant" id="channels" active={tab === 'channels'}>
        {tab === 'channels' && <TenantChannels tenantId={id} canWrite={can('channels:write')} canVerify={can('channels:verify')} />}
      </TabPanel>

      <TabPanel tabsId="tenant" id="usage" active={tab === 'usage'}>
        {usage.error && <Alert variant="error" className="mb-ds-4">{usage.error}</Alert>}
        {usage.data && (
          <>
            <Card title={t('usage.messages_per_day')} className="mb-ds-5">
              <UsageChart rows={usage.data} />
            </Card>
            <TableCard title={t('tenant.tabs.usage')}>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>{t('usage.date')}</TableHeaderCell>
                    <TableHeaderCell align="end">{t('tenants.active_users')}</TableHeaderCell>
                    <TableHeaderCell align="end">{t('tenants.patients')}</TableHeaderCell>
                    <TableHeaderCell align="end">{t('usage.appointments')}</TableHeaderCell>
                    <TableHeaderCell align="end">{t('usage.messages')}</TableHeaderCell>
                    <TableHeaderCell align="end">{t('usage.documents')}</TableHeaderCell>
                    <TableHeaderCell align="end">{t('tenants.storage')}</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {usage.data.length === 0 && <TableEmpty colSpan={7} message={t('usage.empty')} />}
                  {[...usage.data].reverse().map((row) => (
                    <TableRow key={row.date}>
                      <TableCell>
                        <span dir="ltr">{row.date}</span>
                      </TableCell>
                      <TableCell align="end">{number.format(row.active_users)}</TableCell>
                      <TableCell align="end">{number.format(row.patients)}</TableCell>
                      <TableCell align="end">{number.format(row.appointments)}</TableCell>
                      <TableCell align="end">{number.format(row.messages_whatsapp + row.messages_sms + row.messages_email)}</TableCell>
                      <TableCell align="end">{number.format(row.documents)}</TableCell>
                      <TableCell align="end">
                        <span dir="ltr">{bytes(row.storage_bytes)}</span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          </>
        )}
      </TabPanel>

      <TabPanel tabsId="tenant" id="audit" active={tab === 'audit'}>
        {audit.error && <Alert variant="error" className="mb-ds-4">{audit.error}</Alert>}
        <TableCard title={t('tenant.tabs.audit')}>
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('audit.time')}</TableHeaderCell>
                <TableHeaderCell>{t('audit.operator')}</TableHeaderCell>
                <TableHeaderCell>{t('audit.action')}</TableHeaderCell>
                <TableHeaderCell>{t('audit.reason')}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {audit.data?.length === 0 && <TableEmpty colSpan={4} message={t('audit.empty')} />}
              {audit.data?.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="whitespace-nowrap text-text-secondary">{when(entry.created_at)}</TableCell>
                  <TableCell>{entry.admin?.name ?? t('audit.nobody')}</TableCell>
                  <TableCell>
                    <span dir="ltr" className="font-data text-sm">
                      {entry.action}
                    </span>
                  </TableCell>
                  <TableCell className="text-sm text-text-secondary">{entry.reason ?? t('audit.none')}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      </TabPanel>

      <ReasonDialog
        open={factorReset !== null}
        title={factorReset ? t('tenant.reset_factor_title', { name: factorReset.name }) : ''}
        explain={factorReset ? t('tenant.reset_factor_explain', { email: factorReset.email }) : ''}
        confirmLabel={t('tenant.reset_factor')}
        danger
        onClose={() => setFactorReset(null)}
        onConfirm={async (reason) => {
          if (!factorReset) return;
          await tenantsApi.resetStaffFactor(id, factorReset.id, reason);
          setStaffVersion((v) => v + 1);
          toast.show({ variant: 'success', message: t('tenant.reset_factor_done') });
        }}
      />
    </>
  );
}
