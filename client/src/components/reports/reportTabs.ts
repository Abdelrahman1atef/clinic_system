import type { PermissionScope } from '../../hooks/usePermissions';
import type { GroupBy, ReportScope } from '../../api/reports';
import type { BusinessReportInput } from '../../reports/businessReportData';

/**
 * 025 research R12 (FR-027, MVP v1.20 §15 rule 3): the *Reports* page tabs in the §1 Owner order and which of them each
 * Reports Read scope may open — Owner/Admin (`all`) every tab, the doctor (`summary`) their own practice (no
 * outstanding list), the accountant (`financial`) the money only.
 */
export const REPORT_TABS = ['revenue', 'patients', 'appointments', 'outstanding'] as const;
export type ReportTab = (typeof REPORT_TABS)[number];

const TABS_BY_SCOPE: Record<ReportScope, readonly ReportTab[]> = {
  all: REPORT_TABS,
  summary: ['revenue', 'patients', 'appointments'],
  financial: ['revenue', 'outstanding'],
};

/** The report scope of a Reports Read grant (`own` is not a Reports Read qualifier; it reads as the narrowest). */
export const reportScopeOf = (scope: PermissionScope | null | undefined): ReportScope | null => {
  if (!scope) return null;
  if (scope === 'all' || scope === 'financial') return scope;
  return 'summary';
};

/** The tabs a caller may open, in the Owner order; none without Reports Read. */
export const tabsFor = (scope: PermissionScope | null | undefined): ReportTab[] => {
  const reportScope = reportScopeOf(scope);
  return reportScope ? [...TABS_BY_SCOPE[reportScope]] : [];
};

export const isReportTab = (value: unknown): value is ReportTab => typeof value === 'string' && (REPORT_TABS as readonly string[]).includes(value);

export const isTabAllowed = (tab: unknown, scope: PermissionScope | null | undefined): tab is ReportTab => isReportTab(tab) && tabsFor(scope).includes(tab);

/** Tabs with rows per day/week/month (the grouping control); Outstanding has no period at all. */
export const TABS_WITH_GROUPING: readonly ReportTab[] = ['revenue', 'patients', 'appointments'];
export const TABS_WITH_PERIOD: readonly ReportTab[] = ['revenue', 'patients', 'appointments'];
/** Tabs offering the provider filter to `all` / `financial` callers (contracts/ui.md *ReportFilters*). */
export const TABS_WITH_PROVIDER: readonly ReportTab[] = ['revenue', 'appointments'];

/** The filters a tab body runs with — resolved from the page address (`Reports.tsx`). */
export interface ReportTabFilters {
  from: string;
  to: string;
  group_by: GroupBy;
  branch_id: string | null;
  provider_id: string | null;
}

/**
 * What the *Reports* page hands a tab body (`RevenueTab`, `PatientsTab`, …): the filters, the caller's scope, and two
 * callbacks — the answer's *generated at* time with its refresh (the header's *As of* + *Refresh*), and a failed
 * request (field errors under the filter controls).
 */
export interface ReportTabProps {
  filters: ReportTabFilters;
  scope: ReportScope;
  onGenerated: (generatedAt: string | null, refresh: (() => void) | null) => void;
  onError: (error: unknown) => void;
  /** Changes the page's filters (e.g. a doctor row filters the page to that provider). */
  onFilter: (patch: Partial<ReportTabFilters>) => void;
  /**
   * US7 (FR-036): hands the page the tab's figures for *Print* once the tab has loaded (`null` while it has not) — a
   * loader, so sections the screen loads later (by doctor, the no-show list, …) are fetched when printing.
   */
  onPrintable?: (source: PrintSource | null) => void;
}

/** Gathers every table of a tab for the PDF (the screen's answer, plus the sections it loads on first view). */
export type PrintSource = () => Promise<BusinessReportInput>;
