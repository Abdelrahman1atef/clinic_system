import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown, LayoutDashboard, Settings, UserPlus } from 'lucide-react';
import type { TodayCard } from '../../api/appointments';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { visibleSections } from '../../layout/navigation';
import { localToday, dateLocale } from '../../utils/date';
import { personNames } from '../../utils/names';
import { Button, PageHeader, cn } from '../ui';
import { useTodayBoard } from '../appointments/useTodayBoard';
import { patientCardOf } from '../appointments/todayGroups';
import { PatientSearchBox } from '../patients/PatientSearchBox';
import { PreVisitPanel } from '../patients/PreVisitPanel';
import { BillsToCollect } from './BillsToCollect';
import { MyCard } from './MyCard';
import { OnboardingChecklist } from './OnboardingChecklist';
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

/** 065: the Owner opens one section for clinic administration links and setup details. */
const ClinicSettings = ({ initiallyOpen }: { initiallyOpen: boolean }) => {
  const { t } = useTranslation();
  const { canAny, canFullyAny } = usePermissions();
  const [open, setOpen] = useState(initiallyOpen);
  const section = useRef<HTMLElement>(null);
  const links = visibleSections(canAny, canFullyAny).find((section) => section.labelKey === 'nav.administration')?.items ?? [];
  useEffect(() => {
    if (initiallyOpen) section.current?.scrollIntoView?.({ block: 'start' });
  }, [initiallyOpen]);
  return (
    <section ref={section} id="setup" className="mb-ds-4 pt-ds-4">
      <Button variant="secondary" className="mb-ds-3" aria-expanded={open} aria-controls="clinic-settings-links" onClick={() => setOpen(!open)}>
        <Settings className="h-4 w-4" aria-hidden="true" />
        {t('dashboard.clinic_settings')}
        <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </Button>
      {/* Owner's request 2026-11-23: a framed panel with room at the top, the links in groups, each a compact button with its menu
          icon (one line high). */}
      <div id="clinic-settings-links" hidden={!open} className="mb-ds-4 rounded-md border border-border bg-surface px-ds-4 pb-ds-4 pt-ds-5 shadow-xs">
        <div className="grid grid-cols-1 gap-x-ds-5 gap-y-ds-4 md:grid-cols-2 xl:grid-cols-3">
          {groupLinks(links).map(({ key, items }) => (
            <section key={key} aria-labelledby={`settings-group-${key}`}>
              <h3 id={`settings-group-${key}`} className="mb-ds-2 text-sm font-semibold text-text-secondary">{t(`dashboard.settings_groups.${key}`)}</h3>
              <ul className="space-y-ds-1">
                {items.map(({ to, labelKey, icon: Icon }) => (
                  <li key={to}>
                    <Link
                      to={to}
                      className="flex items-center gap-ds-2 rounded-md border border-border px-ds-3 py-ds-1 text-md text-text transition-colors hover:border-primary hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
      </div>
      <OnboardingChecklist compact={!open} />
    </section>
  );
};

/**
 * 021 US16 (FR-103–FR-107; MVP v1.16 §8 rules 18–19, §15 note; research R37; contracts/ui.md §11): the home page of
 * every user who reads appointments. The top row holds *My card*, today's statistics and the patient search; the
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
  const { can, isProvider, roles } = usePermissions();
  const location = useLocation();
  const settingsRequested = location.hash === '#setup';
  // The server selects the clinic's day until the user explicitly chooses a different date.
  const [day, setDay] = useState<string>();
  const board = useTodayBoard({ date: day });
  const date = board.data?.today ?? localToday();
  const waitingDate = day ?? date;
  // A row hands its card over; a search result takes the patient's card from the list shown, else (`undefined`) the
  // panel reads the day itself — smoke walk 1 D1 (FR-113).
  const [preview, setPreview] = useState<{ patientId: string; card?: TodayCard } | null>(null);

  // Smoke walk 1: the Arabic name in the Arabic interface (English without one).
  const name = user ? personNames(user, i18n.language).primary : '';
  const subtitle = new Date(`${date}T00:00:00Z`).toLocaleDateString(dateLocale(i18n.language), {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
  // After each good load of the list (its time), or once its first load has failed; nothing while it is on its way.
  const statsKey = board.updatedAt ?? (board.loading ? null : 'unavailable');
  const searchable = can('patients', 'read');
  const waiting = <WaitingList board={board} date={waitingDate} onDateChange={(value) => setDay(value === date ? undefined : value)} onOpen={(card) => setPreview({ patientId: card.patient.id, card })} />;

  const reception = roles.includes('receptionist') && !isProvider;
  const newPatient = (
    can('patients', 'create') && (
      <Button onClick={() => navigate('/patients/new')}>
        <UserPlus className="h-4 w-4" aria-hidden="true" />
        {t('dashboard.new_patient')}
      </Button>
    )
  );
  const greeting = (
    <PageHeader
      className="mb-ds-4"
      title={t('dashboard.greeting', { name })}
      icon={<LayoutDashboard />}
      subtitle={subtitle}
      actions={reception ? undefined : newPatient}
    />
  );
  const clinicSetup = roles.includes('owner')
    ? <ClinicSettings key={settingsRequested ? location.key : 'dashboard'} initiallyOpen={settingsRequested} />
    : <OnboardingChecklist />;
  const staffAndSearch = (
    <div className={cn('mb-ds-4 grid grid-cols-1 gap-ds-4', searchable && 'md:grid-cols-2')}>
      <MyCard />
      {searchable && (
        <PatientSearchBox onSelect={(patient) => setPreview({ patientId: patient.id, card: patientCardOf(board.data?.cards, patient.id) ?? undefined })} />
      )}
    </div>
  );

  return (
    <div data-testid="clinic-dashboard">
      {!reception && greeting}
      {/* 031 (MVP v1.26 §26 G22): a self-service clinic's first steps, until the Owner or Admin hides them. */}
      {/* Owner's request 2026-11-23: space between the doctor's waiting list and the cards below it. */}
      {isProvider && <div className="mb-ds-5">{waiting}</div>}
      {reception && <BillsToCollect />}
      {!reception && clinicSetup}
      {/* 060 (MVP v1.60 §12 rule 40): the desk's bills to collect, above the waiting room. */}
      {!reception && <BillsToCollect />}

      {reception && newPatient && <div className="mb-ds-3">{newPatient}</div>}
      {!reception && staffAndSearch}
      <div className="mb-ds-4">
        {/* 025 (MVP v1.20 §15 rule 2, D5): Reports Read holders see one card with every figure of the day. */}
        {!reception && can('reports', 'read') ? <TodayAtAGlance date={date} reloadKey={statsKey} /> : <TodayStats date={date} reloadKey={statsKey} compact={reception} />}
      </div>

      {!isProvider && waiting}
      {reception && (
        <div className="mt-ds-5">
          {greeting}
          {staffAndSearch}
          {clinicSetup}
          {can('reports', 'read') && <TodayAtAGlance date={date} reloadKey={statsKey} />}
        </div>
      )}

      {preview && <PreVisitPanel open patientId={preview.patientId} card={preview.card} date={board.data?.date ?? waitingDate} onClose={() => setPreview(null)} />}
    </div>
  );
};

export default ClinicDashboard;
