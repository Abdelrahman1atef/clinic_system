import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LayoutDashboard, UserPlus, Wallet } from 'lucide-react';
import type { TodayCard } from '../../api/appointments';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { visibleSections } from '../../layout/navigation';
import { localToday, dateLocale } from '../../utils/date';
import { personNames } from '../../utils/names';
import { Button, cn } from '../ui';
import { useTodayBoard } from '../appointments/useTodayBoard';
import { patientCardOf } from '../appointments/todayGroups';
import { PatientSearchBox } from '../patients/PatientSearchBox';
import { PreVisitPanel } from '../patients/PreVisitPanel';
import { BillsToCollect } from './BillsToCollect';
import { TodayAtAGlance } from './TodayAtAGlance';
import { TodayStats } from './TodayStats';
import { WaitingList } from './WaitingList';

/** Owner's request 2026-11-23: the clinic settings links in groups (a link not named here goes to *Other*). */
const SETTINGS_GROUPS: readonly { key: string; routes: readonly string[] }[] = [
  { key: 'team', routes: ['/admin/users', '/admin/roles', '/admin/staff-chat', '/admin/support-access'] },
  { key: 'clinic', routes: ['/admin/org', '/admin/branch', '/admin/address', '/admin/communication'] },
  { key: 'billing', routes: ['/admin/services', '/admin/insurance-companies', '/admin/billing', '/admin/einvoicing'] },
  { key: 'clinical', routes: ['/admin/clinical-content', '/admin/text-suggestions', '/admin/drugs', '/admin/prescription-sets', '/admin/document-wording'] },
  { key: 'account', routes: ['/admin/plan', '/admin/subscription'] },
  { key: 'data', routes: ['/admin/clinic-data', '/admin/data-requests', '/admin/clinical-export', '/admin/audit-logs'] },
];

const groupLinks = <T extends { to: string }>(links: readonly T[]) => {
  const named = new Set(SETTINGS_GROUPS.flatMap((group) => group.routes));
  return [
    ...SETTINGS_GROUPS.map((group) => ({ key: group.key, items: group.routes.flatMap((route) => links.filter((link) => link.to === route)) })),
    { key: 'other', items: links.filter((link) => !named.has(link.to)) },
  ].filter((group) => group.items.length > 0);
};

/** 065: the Owner opens one section for clinic administration links. */
export const ClinicSettings = () => {
  const { t } = useTranslation();
  const { canAny, canFullyAny } = usePermissions();
  const links = visibleSections(canAny, canFullyAny).find((section) => section.labelKey === 'nav.administration')?.items ?? [];
  return (
    <section id="clinic-settings" className="min-w-0">
      <div id="clinic-settings-links" className="grid grid-cols-1 gap-ds-4 md:grid-cols-2 xl:grid-cols-3">
            {groupLinks(links).map(({ key, items }) => (
              <section key={key} aria-labelledby={`settings-group-${key}`} className="rounded-md border border-border bg-surface p-ds-4 shadow-xs">
                <h2 id={`settings-group-${key}`} className="mb-ds-3 text-md font-semibold text-text">{t(`dashboard.settings_groups.${key}`)}</h2>
                <ul className="grid grid-cols-1 gap-ds-2 sm:grid-cols-2 xl:grid-cols-1">
                  {items.map(({ to, labelKey, icon: Icon }) => (
                    <li key={to}>
                      <Link
                        to={to}
                        className="flex min-h-10 items-center gap-ds-2 rounded-md bg-surface-subtle px-ds-3 py-ds-2 text-md text-text transition-colors hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                        <span className="truncate">{t(labelKey)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
      </div>
    </section>
  );
};

/**
 * 021 US16 (FR-103–FR-107; MVP v1.16 §8 rules 18–19, §15 note; research R37; contracts/ui.md §11): the home page of
 * every user who reads appointments. The top row holds the greeting, role, date and patient actions; the
 * waiting list (the Today board of US3, in one column) is below. The figures reload with the list, so they always
 * describe the same appointments: a doctor's own, the branch's for the front desk and the owner. Choosing a row or a
 * search result opens the pre-visit panel, which starts nothing.
 *
 * 025 (MVP v1.20 §15 rule 2, D5): for Reports Read holders the statistics card is *Today at a glance* — the §15 figures
 * and 021's in one card, reloaded with the same list.
 */
export const ClinicDashboard = () => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { can, isProvider, roles, roleLabel } = usePermissions();
  // The server selects the clinic's day until the user explicitly chooses a different date.
  const [day, setDay] = useState<string>();
  const board = useTodayBoard({ date: day });
  const date = board.data?.today ?? localToday();
  const waitingDate = day ?? date;
  // A row hands its card over; a search result takes the patient's card from the list shown, else (`undefined`) the
  // panel reads the day itself — smoke walk 1 D1 (FR-113).
  const [preview, setPreview] = useState<{ patientId: string; card?: TodayCard } | null>(null);

  // Smoke walk 1: the Arabic name in the Arabic interface (English without one).
  const subtitle = new Date(`${date}T00:00:00Z`).toLocaleDateString(dateLocale(i18n.language), {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
  // After each good load of the list (its time), or once its first load has failed; nothing while it is on its way.
  const statsKey = board.updatedAt ?? (board.loading ? null : 'unavailable');
  const searchable = can('patients', 'read');
  const reception = roles.includes('receptionist') && !isProvider;
  const waiting = <WaitingList board={board} date={waitingDate} onDateChange={(value) => setDay(value === date ? undefined : value)} onOpen={(card) => setPreview({ patientId: card.patient.id, card })} />;

  const name = user ? personNames(user, i18n.language).primary : '';
  const newPatient = (
    can('patients', 'create') && (
      <Button onClick={() => navigate('/patients/new')}>
        <UserPlus className="h-4 w-4" aria-hidden="true" />
        {t('dashboard.new_patient')}
      </Button>
    )
  );
  return (
    <div data-testid="clinic-dashboard">
      <section className="mb-ds-4 rounded-md border border-border bg-surface px-ds-4 py-ds-3 shadow-xs">
        <div className="grid grid-cols-1 items-center gap-ds-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
          <div className="flex min-w-0 items-center gap-ds-3">
            <span className="inline-flex shrink-0 text-primary [&>svg]:h-6 [&>svg]:w-6" aria-hidden="true"><LayoutDashboard /></span>
            <div className="min-w-0">
              <h1 className="truncate text-h2 font-semibold text-text">{t('dashboard.greeting', { name })}</h1>
              <div className="mt-1 flex flex-wrap items-center gap-x-ds-2 text-sm text-text-secondary">
                <span className="truncate">{roleLabel}</span>
                {user?.employee_number && <><span aria-hidden="true">·</span><span>{t('dashboard.employee_number')}: <bdi dir="ltr" className="font-medium">{user.employee_number}</bdi></span></>}
                <span aria-hidden="true">·</span>
                <time dateTime={date} className="whitespace-nowrap">{subtitle}</time>
                {can('income', 'read') && <>
                  <span aria-hidden="true">·</span>
                  <Button size="sm" variant="secondary" className="px-2 py-1 text-primary border-primary/40 hover:border-primary" onClick={() => navigate('/billing/income')}>
                    <Wallet className="h-4 w-4" aria-hidden="true" />
                    {t('income.my_income')}
                  </Button>
                </>}
              </div>
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-ds-2 sm:flex-row sm:items-center">
          {searchable && <div className="min-w-0 flex-1"><PatientSearchBox inline onSelect={(patient) => setPreview({ patientId: patient.id, card: patientCardOf(board.data?.cards, patient.id) ?? undefined })} /></div>}
          <div className="flex shrink-0 items-center gap-ds-2">
            {newPatient}
          </div>
          </div>
        </div>
      </section>
      {/* 031 (MVP v1.26 §26 G22): a self-service clinic's first steps, until the Owner or Admin hides them. */}
      {/* Owner's request 2026-11-23: space between the doctor's waiting list and the cards below it. */}
      <BillsToCollect />
      <div className={cn('mb-ds-4', isProvider && 'mt-ds-5')}>{waiting}</div>
      <div className="mb-ds-4">
        {/* 025 (MVP v1.20 §15 rule 2, D5): Reports Read holders see one card with every figure of the day. */}
        {can('reports', 'read') ? <TodayAtAGlance date={date} reloadKey={statsKey} /> : <TodayStats date={date} reloadKey={statsKey} compact={reception} />}
      </div>

      {preview && <PreVisitPanel open patientId={preview.patientId} card={preview.card} date={board.data?.date ?? waitingDate} onClose={() => setPreview(null)} />}
    </div>
  );
};

export default ClinicDashboard;
