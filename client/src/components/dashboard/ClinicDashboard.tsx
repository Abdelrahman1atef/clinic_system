import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LayoutDashboard, Settings, UserPlus } from 'lucide-react';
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
    <section ref={section} id="setup" className="mb-ds-4">
      <Button variant="secondary" className="mb-ds-3" aria-expanded={open} aria-controls="clinic-settings-links" onClick={() => setOpen(!open)}>
        <Settings className="h-4 w-4" aria-hidden="true" />
        {t('dashboard.clinic_settings')}
      </Button>
      <div id="clinic-settings-links" hidden={!open}>
        <ul className="mb-ds-4 grid grid-cols-1 gap-ds-2 md:grid-cols-2">
          {links.map((item) => <li key={item.to}><Link className="text-primary underline" to={item.to}>{t(item.labelKey)}</Link></li>)}
        </ul>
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
  // The clinic's day when the page opened: a dashboard left open across midnight keeps its day until reloaded.
  const [date] = useState(localToday);
  // Reception notes N11/N19: the waiting room may show another day (read-only); the figures stay on today, as they say.
  const [day, setDay] = useState(date);
  const board = useTodayBoard({ date: day });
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
  const waiting = <WaitingList board={board} date={day} onDateChange={setDay} onOpen={(card) => setPreview({ patientId: card.patient.id, card })} />;

  return (
    <div data-testid="clinic-dashboard">
      <PageHeader
        className="mb-ds-4"
        title={t('dashboard.greeting', { name })}
        icon={<LayoutDashboard />}
        subtitle={subtitle}
        actions={
          // 014 P1 (S002-3): register a walk-in straight from the dashboard.
          can('patients', 'create') && (
            <Button onClick={() => navigate('/patients/new')}>
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              {t('dashboard.new_patient')}
            </Button>
          )
        }
      />

      {/* 031 (MVP v1.26 §26 G22): a self-service clinic's first steps, until the Owner or Admin hides them. */}
      {isProvider && waiting}
      {roles.includes('owner') ? <ClinicSettings key={settingsRequested ? location.key : 'dashboard'} initiallyOpen={settingsRequested} /> : <OnboardingChecklist />}
      {/* 060 (MVP v1.60 §12 rule 40): the desk's bills to collect, above the waiting room. */}
      <BillsToCollect />

      {/* Live walk 2026-10-21 (owner's request): the two short cards share a row and the day's figures take the full
          width below them — side by side, the figures made a tall column beside a large empty space.
          Reception notes N10/N17 (2026-10-21/22): tighter gaps, compact cards and folded figures on a short screen, so the
          waiting room shows without scrolling on a 1366×768 laptop. */}
      <div className={cn('mb-ds-4 grid grid-cols-1 gap-ds-4', searchable && 'md:grid-cols-2')}>
        <MyCard />
        {searchable && (
          <PatientSearchBox onSelect={(patient) => setPreview({ patientId: patient.id, card: patientCardOf(board.data?.cards, patient.id) ?? undefined })} />
        )}
      </div>
      <div className="mb-ds-4">
        {/* 025 (MVP v1.20 §15 rule 2, D5): Reports Read holders see one card with every figure of the day. */}
        {can('reports', 'read') ? <TodayAtAGlance date={date} reloadKey={statsKey} /> : <TodayStats date={date} reloadKey={statsKey} />}
      </div>

      {!isProvider && waiting}

      {preview && <PreVisitPanel open patientId={preview.patientId} card={preview.card} date={day} onClose={() => setPreview(null)} />}
    </div>
  );
};

export default ClinicDashboard;
