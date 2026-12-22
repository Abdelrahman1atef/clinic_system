import { useCallback, useEffect, useMemo, useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { ChartColumn } from 'lucide-react';
import * as billingApi from '../api/billing';
import * as branchesApi from '../api/branches';
import type { PersonRef } from '../api/reports';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { localToday } from '../utils/date';
import { useWeekStartsOn } from '../hooks/useWeekStartsOn';
import { personNames } from '../utils/names';
import { personName } from '../components/billing/status';
import { Button, EmptyState, PageHeader, TabPanel, Tabs } from '../components/ui';
import { HistoricalRefunds } from '../components/reports/HistoricalRefunds';
import { GeneratedAt } from '../components/reports/GeneratedAt';
import { PrintReportButton } from '../components/reports/PrintReportButton';
import { AppointmentsTab } from '../components/reports/AppointmentsTab';
import { OutstandingTab } from '../components/reports/OutstandingTab';
import { PatientsTab } from '../components/reports/PatientsTab';
import { RevenueTab } from '../components/reports/RevenueTab';
import { ReportFilters, type BranchOption, type ReportFiltersValue } from '../components/reports/ReportFilters';
import { customPatch, readFilters, tabFilters, writeFilters, type AddressPatch } from '../components/reports/reportAddress';
import {
  TABS_WITH_GROUPING, TABS_WITH_PERIOD, TABS_WITH_PROVIDER, isTabAllowed, reportScopeOf, tabsFor,
  type PrintSource, type ReportTab, type ReportTabFilters, type ReportTabProps,
} from '../components/reports/reportTabs';

const TABS_ID = 'reports';

/** The body of each tab (US2 revenue, US5 patients, US4 appointments, US3 outstanding). */
const TAB_BODIES: Partial<Record<ReportTab, ComponentType<ReportTabProps>>> = {
  revenue: RevenueTab,
  patients: PatientsTab,
  appointments: AppointmentsTab,
  outstanding: OutstandingTab,
};

interface Generated {
  at: string | null;
  refresh: (() => void) | null;
}

/**
 * 025 research R12 (contracts/ui.md *Reports*, FR-027, FR-031, FR-040): the reports in the §1 Owner order — Revenue,
 * Patients, Appointments, Outstanding — offering only the tabs the caller's Reports Read scope allows (the doctor their
 * own practice, the accountant the money). The tab and every filter live in the address, so a report can be bookmarked
 * and shared; an unknown or refused tab opens the first allowed one. *As of* + *Refresh* belong to the open tab's answer.
 */
export default function Reports() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { can, canFully, roles, scopeOf } = usePermissions();
  const grant = scopeOf('reports', 'read');
  const scope = reportScopeOf(grant) ?? 'summary';
  const tabs = useMemo(() => tabsFor(grant), [grant]);
  const [params, setParams] = useSearchParams();
  const today = localToday();

  const requested = params.get('tab');
  const tab: ReportTab = isTabAllowed(requested, grant) ? requested : (tabs[0] ?? 'revenue');

  // An unknown or refused tab in the address is replaced by the one shown.
  useEffect(() => {
    if (requested !== null && requested !== tab) setParams((previous) => writeFilters(previous, { tab }), { replace: true });
  }, [requested, tab, setParams]);

  // Owner decision 2026-12-22: the clinic's first day of the week decides where *This week* starts.
  const weekStartsOn = useWeekStartsOn();
  const filters = useMemo(() => readFilters(params, today, weekStartsOn), [params, today, weekStartsOn]);

  const [generated, setGenerated] = useState<Generated>({ at: null, refresh: null });
  const [error, setError] = useState<unknown>(null);
  const [historicalOpen, setHistoricalOpen] = useState(false);
  // US7: the open tab's figures for *Print* (set by the tab once it has loaded).
  const [printSource, setPrintSource] = useState<PrintSource | null>(null);

  const navigate = useCallback(
    (patch: AddressPatch) => {
      setError(null);
      setParams((previous) => writeFilters(previous, patch), { replace: true });
    },
    [setParams]
  );

  const changeFilters = (patch: Partial<ReportFiltersValue>) =>
    navigate(patch.period === 'custom' && patch.from === undefined && patch.to === undefined ? customPatch(filters) : patch);

  const changeTab = (next: ReportTab) => {
    setGenerated({ at: null, refresh: null });
    setPrintSource(null);
    navigate({ tab: next });
  };

  const onGenerated = useCallback((at: string | null, refresh: (() => void) | null) => setGenerated({ at, refresh }), []);
  // A function in state is set through an updater (else React would call it).
  const onPrintable = useCallback((source: PrintSource | null) => setPrintSource(() => source), []);
  // A tab narrows the page (e.g. a doctor row → that provider); `null` means every branch / provider.
  const onFilter = useCallback(
    (patch: Partial<ReportTabFilters>) => {
      const next: AddressPatch = {};
      if ('branch_id' in patch) next.branch_id = patch.branch_id ?? '';
      if ('provider_id' in patch) next.provider_id = patch.provider_id ?? '';
      if (patch.group_by) next.group_by = patch.group_by;
      if (patch.from || patch.to) Object.assign(next, { period: 'custom', from: patch.from ?? filters.from, to: patch.to ?? filters.to });
      navigate(next);
    },
    [navigate, filters.from, filters.to]
  );

  // The branch filter (only for organisations with more than one) and, for Owner, Admin and the accountant, the providers.
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [providers, setProviders] = useState<PersonRef[]>([]);
  const mayFilterProvider = scope !== 'summary';
  const readsBranches = can('branches', 'read');
  const readsAllIncome = canFully('invoices', 'read');

  useEffect(() => {
    if (!readsBranches) return;
    let cancelled = false;
    branchesApi
      .list()
      .then((list) => {
        if (!cancelled) setBranches(list.map((b) => ({ id: b.id, name: b.name, name_ar: b.name_ar ?? null })));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [readsBranches]);

  useEffect(() => {
    if (!mayFilterProvider || !readsAllIncome) return;
    let cancelled = false;
    billingApi
      .providerIncome()
      .then((income) => {
        if (!cancelled) setProviders(income.providers);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mayFilterProvider, readsAllIncome]);

  const withProvider = mayFilterProvider && TABS_WITH_PROVIDER.includes(tab);
  const Body = TAB_BODIES[tab];
  const subtitle = t(`reports.page.subtitle_${scope}`);
  const bodyFilters = tabFilters(filters, withProvider);

  // The PDF names the branch and the provider (the doctor's own practice is theirs).
  const language = i18n.language;
  const branch = branches.find((b) => b.id === bodyFilters.branch_id);
  const provider = providers.find((p) => p.id === bodyFilters.provider_id);
  const printFilters = {
    from: bodyFilters.from,
    to: bodyFilters.to,
    group_by: bodyFilters.group_by,
    branch: branch ? personName(branch, language) : null,
    provider: scope === 'summary' ? (user ? personNames(user, language).primary : null) : provider ? personName(provider, language) : null,
  };

  return (
    <div>
      <PageHeader
        title={t('reports.page.title')}
        subtitle={subtitle}
        icon={<ChartColumn />}
        actions={
          <>
            {Body && <PrintReportButton tab={tab} source={printSource} filters={printFilters} />}
            {roles.includes('owner') && (scope === 'all' || scope === 'financial') && (
              <Button variant="secondary" onClick={() => setHistoricalOpen(true)}>{t('settlement.historical_title')}</Button>
            )}
            <GeneratedAt generatedAt={generated.at} onRefresh={generated.refresh} />
          </>
        }
      />
      {historicalOpen && <HistoricalRefunds from={filters.from} to={filters.to} branches={branches} onClose={() => setHistoricalOpen(false)} />}

      <Tabs id={TABS_ID} label={t('reports.page.tabs_label')} items={tabs.map((id) => ({ id, label: t(`reports.tabs.${id}`) }))} value={tab} onChange={changeTab} />

      {tabs.map((id) => (
        <TabPanel key={id} tabsId={TABS_ID} id={id} active={id === tab} className="pt-ds-5">
          {id === tab && (
            <>
              <ReportFilters
                value={filters}
                onChange={changeFilters}
                today={today}
                weekStartsOn={weekStartsOn}
                branches={branches}
                providers={withProvider ? providers : null}
                showPeriod={TABS_WITH_PERIOD.includes(tab)}
                showGrouping={TABS_WITH_GROUPING.includes(tab)}
                error={error}
              />
              {Body ? (
                <Body filters={bodyFilters} scope={scope} onGenerated={onGenerated} onError={setError} onFilter={onFilter} onPrintable={onPrintable} />
              ) : (
                <EmptyState icon={<ChartColumn />} title={t('reports.empty')} />
              )}
            </>
          )}
        </TabPanel>
      ))}
    </div>
  );
}
