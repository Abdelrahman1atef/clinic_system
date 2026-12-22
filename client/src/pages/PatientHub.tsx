import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CalendarPlus, ClipboardList, FileText, MessageSquare, Stethoscope, Upload, User, UserPen } from 'lucide-react';
import * as patientsApi from '../api/patients';
import * as encountersApi from '../api/encounters';
import * as appointmentsApi from '../api/appointments';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { useEntitlements } from '../hooks/useEntitlements';
import { useFormatTime } from '../utils/time';
import { localToday } from '../utils/date';
import { personNames } from '../utils/names';
import { startVisitFromAppointment } from '../components/encounters/startVisit';
import { WalkInCheckInDialog } from '../components/appointments/WalkInCheckInDialog';
import { PaymentDialog, type PaymentDialogProps } from '../components/billing/PaymentDialog';
import { AppointmentDialog } from '../components/appointments/AppointmentDialog';
import { PlanFormDialog } from '../components/treatment-plans/PlanFormDialog';
import { DocumentUploadDialog } from '../components/documents/DocumentUploadDialog';
import { DocumentViewer } from '../components/documents/DocumentViewer';
import { ACCEPT } from '../components/documents/documents';
import { DocumentsRefreshContext } from '../components/documents/documents-refresh';
import { ExaminerDialog } from '../components/perio/ExaminerDialog';
import { useStartPerioExam } from '../components/perio/useStartPerioExam';
import { PatientHubHeader, type HubAction, type TodaysVisit } from '../components/patients/hub/PatientHubHeader';
import { CoverageDialog } from '../components/patients/CoverageDialog';
import { OverviewTab } from '../components/patients/hub/OverviewTab';
import { VisitsTab } from '../components/patients/hub/VisitsTab';
import { AppointmentsTab } from '../components/patients/hub/AppointmentsTab';
import { ChartTab } from '../components/patients/hub/ChartTab';
import { PerioTab } from '../components/patients/hub/PerioTab';
import { PlansTab } from '../components/patients/hub/PlansTab';
import { BillingTab } from '../components/billing/BillingTab';
import { MessagesTab } from '../components/messages/MessagesTab';
import { SendMessageDialog } from '../components/messages/SendMessageDialog';
import { MessagesRefreshContext } from '../components/messages/messages-refresh';
import { DocumentsTab } from '../components/patients/hub/DocumentsTab';
import { TimelineTab } from '../components/patients/hub/TimelineTab';
import { DEFAULT_HUB_TAB, hubTabFromHash, hubTabsFor, resolveHubTab, type HubTab } from '../components/patients/hub/hubTabs';
import { Alert, EmptyState, Skeleton, TabPanel, Tabs, useToast } from '../components/ui';

/** 038 (MVP v1.34 §27): the skin record is its own chunk — dental clinics never download it. */
const SkinWorkspace = lazy(() => import('../components/derm/SkinWorkspace'));

const TABS_ID = 'hub';

/**
 * 021 US1 (FR-001–FR-011, MVP v1.16 §7 rules 8–9, research R3): the patient hub on `/patients/:id`. A pinned header
 * and one tab at a time; the address carries the tab (`?tab=`), so a link opens it and Back returns to the previous
 * one. The header and Overview come from one summary read; every other tab reads its data when first opened and
 * stays mounted (hidden) afterwards. Tabs the user may not read are not offered — a link to one opens Overview.
 */
export default function PatientHub() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  const { can, isProvider } = usePermissions();
  const { hasModule } = useEntitlements();
  const { user } = useAuth();
  const toast = useToast();

  const [summary, setSummary] = useState<patientsApi.PatientSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [visitError, setVisitError] = useState<string | null>(null);
  const [startingVisit, setStartingVisit] = useState(false);
  // Owner 2026-10-23 (MVP v1.37 §8 rule 22): whether this doctor's walk-in would have to pay first — then it goes through the desk.
  const [walkInDue, setWalkInDue] = useState(false);
  const mayDeskWalkIn = can('appointments', 'create') && can('appointments', 'update');
  useEffect(() => {
    if (!id || !user?.id || !isProvider || !can('encounters', 'create') || !mayDeskWalkIn) {
      setWalkInDue(false);
      return;
    }
    let cancelled = false;
    appointmentsApi
      .visitCategory({ patient_id: id, provider_id: user.id, date: localToday() })
      .then((info) => {
        if (!cancelled) setWalkInDue(info.checkin_payment_required === true && Number(info.consultation_fee ?? 0) > 0);
      })
      .catch(() => {
        if (!cancelled) setWalkInDue(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, user?.id, isProvider, mayDeskWalkIn]);
  const [appointment, setAppointment] = useState<appointmentsApi.Appointment | null>(null);
  const [documentViewerId, setDocumentViewerId] = useState<string | null>(null);
  // 014 P5 (S012-1): *Upload document* opens the file picker straight away.
  const [uploadFiles, setUploadFiles] = useState<File[] | null>(null);
  const [planDialogOpen, setPlanDialogOpen] = useState(false);
  // 037 (MVP v1.33 §8 rule 21): the check-in invoice paid right after a walk-in (*Take the consultation fee now*).
  const [payment, setPayment] = useState<Pick<PaymentDialogProps, 'invoiceId' | 'ticketVisit'> | null>(null);
  const perioExam = useStartPerioExam(id);
  // #407: the pinned block is the compact line plus the tab row from the first paint, at every width. Measured on the real
  // client, the full identity block took 239 px of a 736 px content area at 1280 and 328 px at 390 (Arabic) - and at 390 the
  // condense-on-scroll never fired until the page had scrolled past those 328 px, which is the state the report came from. The
  // compact line keeps the name, number, age, gender, phone, status and the alerts, carries the patient's primary action as a
  // button, and leaves every other field one press away behind *Show details*.
  const condensed = true;

  // 013 B012-7: every documents view of the hub shares one change signal (the timeline and Overview reload on it).
  const [documentsVersion, setDocumentsVersion] = useState(0);
  const bumpDocuments = useCallback(() => setDocumentsVersion((v) => v + 1), []);
  const documentsRefresh = useMemo(() => ({ version: documentsVersion, bump: bumpDocuments }), [documentsVersion, bumpDocuments]);
  // 023: one `messages-changed` signal — a message sent from the header, the Billing tab or an appointment reloads the Messages tab.
  const [messagesVersion, setMessagesVersion] = useState(0);
  const bumpMessages = useCallback(() => setMessagesVersion((v) => v + 1), []);
  const messagesRefresh = useMemo(() => ({ version: messagesVersion, bump: bumpMessages }), [messagesVersion, bumpMessages]);
  const [messageOpen, setMessageOpen] = useState(false);

  // 038 (SC-004): the Skin tab needs the dermatology module — or, once it was removed, the patient's existing skin
  // records (kept readable). A clinic that never held the specialty never sees it.
  const hasSkinRecords = Boolean(summary?.skin);
  const allowed = useMemo(() => hubTabsFor(can).filter((t) => t !== 'skin' || hasModule('derm.chart') || hasSkinRecords), [can, hasModule, hasSkinRecords]);
  const tab = resolveHubTab(searchParams.get('tab') ?? hubTabFromHash(location.hash), allowed);
  // 021 US19: the coverage dialog — from the file-type chip, or `?coverage=1` (a bell alert links here).
  const coverageOpen = searchParams.get('coverage') === '1';
  const setCoverageOpen = useCallback(
    (next: boolean) =>
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          if (next) params.set('coverage', '1');
          else params.delete('coverage');
          return params;
        },
        { replace: true }
      ),
    [setSearchParams]
  );

  // The walk-in check-in — from the header, or `?walk_in=1` (037: *Register and check in* lands here with it open).
  const walkInOpen = searchParams.get('walk_in') === '1';
  const setWalkInOpen = useCallback(
    (next: boolean) =>
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          if (next) params.set('walk_in', '1');
          else params.delete('walk_in');
          return params;
        },
        { replace: true }
      ),
    [setSearchParams]
  );

  // Older links carried a `#section` anchor (014's profile): map it once to the tab's address.
  useEffect(() => {
    const fromHash = hubTabFromHash(location.hash);
    if (!fromHash || searchParams.get('tab')) return;
    navigate({ pathname: location.pathname, search: fromHash === DEFAULT_HUB_TAB ? '' : `?tab=${fromHash}`, hash: '' }, { replace: true });
    // Only on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Smoke walk 1 (FR-003): a link to a tab the user may not open (or to no tab at all) shows Overview — and the address
  // says so: the refused `?tab=` is replaced, without a history entry.
  const requestedTab = searchParams.get('tab');
  useEffect(() => {
    if (requestedTab === null || requestedTab === tab) return;
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        if (tab === DEFAULT_HUB_TAB) params.delete('tab');
        else params.set('tab', tab);
        return params;
      },
      { replace: true }
    );
  }, [requestedTab, tab, setSearchParams]);

  const selectTab = useCallback(
    (next: HubTab) =>
      setSearchParams((prev) => {
        const params = new URLSearchParams(prev);
        if (next === DEFAULT_HUB_TAB) params.delete('tab');
        else params.set('tab', next);
        return params;
      }),
    [setSearchParams]
  );

  // A reload (after a change made from the hub) keeps the tabs mounted; only the first read shows the skeleton.
  const loadSummary = useCallback(async () => {
    try {
      setSummary(await patientsApi.summary(id));
      setLoadError(null);
    } catch (err) {
      if (isApiError(err) && err.status === 404) setSummary(null);
      else setLoadError(isApiError(err) ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    setLoading(true);
    setSummary(null);
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    if (documentsVersion > 0) void loadSummary();
    // Only a documents change triggers this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentsVersion]);

  const openAppointment = useCallback(
    (appointmentId: string) => {
      appointmentsApi
        .get(appointmentId)
        .then(setAppointment)
        .catch((err: unknown) => toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') }));
    },
    [toast, t]
  );

  const startVisit = async (run: () => Promise<string>) => {
    setStartingVisit(true);
    setVisitError(null);
    try {
      // 021 FR-032: the visit offers the way back to the patient.
      navigate(`/encounters/${await run()}?from=overview`);
    } catch (err) {
      setVisitError(isApiError(err) ? err.message || t('errors.unexpected') : t('errors.unexpected'));
      setStartingVisit(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-ds-4">
        <span className="sr-only">{t('common.loading')}</span>
        <Skeleton variant="block" />
        <Skeleton variant="block" />
      </div>
    );
  }
  if (loadError !== null) return <Alert variant="error">{loadError || t('errors.unexpected')}</Alert>;
  if (!summary) return <EmptyState icon={<User />} title={t('patient_profile.not_found')} />;

  const { patient } = summary;
  // FR-011: the system refuses these for an inactive or deceased patient, so they are not offered.
  const active = patient.status === 'active';
  // 013 B009-6 / B009-7: visits are started by providers; one checked in to this provider today starts from its appointment.
  const canStartVisits = isProvider && can('encounters', 'create');
  const today = localToday();
  const waiting = canStartVisits
    ? summary.upcoming_appointments?.find((a) => a.date === today && a.provider.id === user?.id && (a.status === 'checked_in' || a.status === 'in_progress'))
    : undefined;
  const todays: TodaysVisit | null = waiting
    ? {
        text: t('patient_profile.todays_appointment', {
          status: t(`appointments.statuses.${waiting.status}`),
          time: fmt(waiting.start_time),
          provider: i18n.language.startsWith('ar') && waiting.provider.name_ar ? waiting.provider.name_ar : waiting.provider.name,
        }),
        // 051 (MVP v1.49 §8 rule 27): one *Open visit* — it starts the visit or resumes the open one.
        label: waiting.status === 'in_progress' ? t('hub.actions.open_visit') : t('appointments.actions.open_visit'),
        busy: startingVisit,
        onStart: () => void startVisit(() => startVisitFromAppointment(waiting.id)),
      }
    : null;

  const icon = (Icon: typeof User) => <Icon className="h-4 w-4" aria-hidden="true" />;
  const actions: HubAction[] = [];
  if (active && can('appointments', 'create')) {
    actions.push({ id: 'book', label: t('patient_profile.book_appointment'), icon: icon(CalendarPlus), variant: 'primary', onClick: () => navigate('/appointments', { state: { bookPatient: patient } }) });
  }
  // Owner 2026-10-23 (MVP v1.37 §8 rule 22): while the consultation is due first, the doctor's walk-in goes through the desk too.
  if (active && canStartVisits && walkInDue && mayDeskWalkIn) {
    actions.push({ id: 'walk_in_checkin', label: t('patient_profile.walk_in_checkin.button'), icon: icon(FileText), onClick: () => setWalkInOpen(true) });
  } else if (active && canStartVisits) {
    actions.push({
      id: 'walk_in_visit',
      label: t('patient_profile.walk_in_visit'),
      icon: icon(FileText),
      busy: startingVisit,
      onClick: () =>
        void startVisit(async () => {
          // 021 R8 (MVP v1.16 §9 rule 1): the walk-in visit brings its appointment; an overlap is a warning, not a refusal.
          let visit: Awaited<ReturnType<typeof encountersApi.create>>;
          try {
            visit = await encountersApi.create({ patient_id: patient.id });
          } catch (err) {
            // MVP v1.37 §8 rule 22: the server answers 409 when this walk-in must pay at the desk first — open the walk-in check-in.
            if (isApiError(err) && err.status === 409 && err.fieldErrors.patient_id && mayDeskWalkIn) {
              setWalkInDue(true);
              setWalkInOpen(true);
              toast.show({ variant: 'info', message: err.message });
            }
            throw err;
          }
          if (visit.warnings?.includes('appointment.walk_in_overlap')) toast.show({ variant: 'warning', message: t('appointments.warnings.walk_in_overlap') });
          return visit.id;
        }),
    });
  }
  // Front desk: a walk-in is booked into today's next free slot and checked in; the provider opens the visit from it.
  if (active && !canStartVisits && can('appointments', 'create') && can('appointments', 'update')) {
    actions.push({ id: 'walk_in_checkin', label: t('patient_profile.walk_in_checkin.button'), icon: icon(FileText), onClick: () => setWalkInOpen(true) });
  }
  // 023 US1 (SC-001): *Message* → (template) → *Send*; the system refuses messages to an inactive patient.
  if (active && can('messages', 'send')) {
    actions.push({ id: 'message', label: t('messages.message'), icon: icon(MessageSquare), onClick: () => setMessageOpen(true) });
  }
  if (can('documents', 'upload')) {
    actions.push({ id: 'upload', label: t('patient_profile.upload_document'), icon: icon(Upload), files: { name: 'hub-upload-document', accept: ACCEPT, onFiles: setUploadFiles } });
  }
  if (active && can('treatment_plans', 'write')) {
    actions.push({ id: 'new_plan', label: t('treatment_plan.actions.new'), icon: icon(ClipboardList), onClick: () => setPlanDialogOpen(true) });
  }
  if (active && can('perio_chart', 'write')) {
    actions.push({ id: 'new_perio_exam', label: t('hub.actions.new_perio_exam'), icon: icon(Stethoscope), busy: perioExam.creating, onClick: perioExam.begin });
  }
  if (can('patients', 'update')) {
    actions.push({ id: 'edit', label: t('patient_profile.edit_patient'), icon: icon(UserPen), onClick: () => navigate(`/patients/${patient.id}/edit`) });
  }

  const headerError = visitError ?? (perioExam.examinerOpen ? null : perioExam.error);

  return (
    <DocumentsRefreshContext.Provider value={documentsRefresh}>
      <MessagesRefreshContext.Provider value={messagesRefresh}>
        <div>
          <div
            className="sticky -top-ds-7 z-20 -mx-ds-7 mb-ds-4 bg-bg px-ds-7 pt-ds-3 shadow-xs"
            data-testid="hub-header"
            data-condensed={condensed ? 'true' : undefined}
          >
            <PatientHubHeader
              summary={summary}
              condensed={condensed}
              actions={actions}
              todays={todays}
              error={headerError}
              onDismissError={() => {
                setVisitError(null);
                perioExam.setError(null);
              }}
              onOpenAppointment={openAppointment}
              onOpenPerio={() => selectTab('perio')}
              onOpenSkin={() => selectTab('skin')}
              onOpenCoverage={() => setCoverageOpen(true)}
              onOpenBilling={allowed.includes('billing') ? () => selectTab('billing') : undefined}
            />
            <Tabs id={TABS_ID} label={t('hub.tabs.label')} items={allowed.map((key) => ({ id: key, label: t(`hub.tabs.${key}`) }))} value={tab} onChange={selectTab} />
          </div>

          <TabPanel tabsId={TABS_ID} id="overview" active={tab === 'overview'}>
            <OverviewTab summary={summary} onOpenTab={selectTab} onOpenAppointment={openAppointment} onOpenDocument={setDocumentViewerId} />
          </TabPanel>
          {allowed.includes('visits') && (
            <TabPanel tabsId={TABS_ID} id="visits" active={tab === 'visits'}>
              <VisitsTab patientId={patient.id} />
            </TabPanel>
          )}
          {allowed.includes('appointments') && (
            <TabPanel tabsId={TABS_ID} id="appointments" active={tab === 'appointments'}>
              <AppointmentsTab patientId={patient.id} onChanged={() => void loadSummary()} />
            </TabPanel>
          )}
          {allowed.includes('chart') && (
            <TabPanel tabsId={TABS_ID} id="chart" active={tab === 'chart'}>
              <ChartTab patientId={patient.id} patientDateOfBirth={patient.date_of_birth} />
            </TabPanel>
          )}
          {allowed.includes('perio') && (
            <TabPanel tabsId={TABS_ID} id="perio" active={tab === 'perio'}>
              <PerioTab patientId={patient.id} allowNew={active} />
            </TabPanel>
          )}
          {allowed.includes('skin') && (
            <TabPanel tabsId={TABS_ID} id="skin" active={tab === 'skin'}>
              {tab === 'skin' && (
                <Suspense fallback={<Skeleton className="h-96 w-full" />}>
                  <SkinWorkspace patient={patient} initialLesionId={searchParams.get('lesion')} onChanged={() => void loadSummary()} />
                </Suspense>
              )}
            </TabPanel>
          )}
          {allowed.includes('plans') && (
            <TabPanel tabsId={TABS_ID} id="plans" active={tab === 'plans'}>
              <PlansTab patientId={patient.id} onNewPlan={() => setPlanDialogOpen(true)} allowNew={active} />
            </TabPanel>
          )}
          {allowed.includes('documents') && (
            <TabPanel tabsId={TABS_ID} id="documents" active={tab === 'documents'}>
              <DocumentsTab patientId={patient.id} />
            </TabPanel>
          )}
          {allowed.includes('billing') && (
            <TabPanel tabsId={TABS_ID} id="billing" active={tab === 'billing'}>
              <BillingTab patient={patient} onChanged={() => void loadSummary()} />
            </TabPanel>
          )}
          {allowed.includes('messages') && (
            <TabPanel tabsId={TABS_ID} id="messages" active={tab === 'messages'}>
              <MessagesTab patient={patient} />
            </TabPanel>
          )}
          <TabPanel tabsId={TABS_ID} id="timeline" active={tab === 'timeline'}>
            <TimelineTab patientId={patient.id} onOpenAppointment={openAppointment} onOpenDocument={setDocumentViewerId} />
          </TabPanel>

          {can('documents', 'upload') && (
            <DocumentUploadDialog
              open={uploadFiles !== null}
              initialFiles={uploadFiles ?? undefined}
              onClose={() => setUploadFiles(null)}
              onUploaded={bumpDocuments}
              patientId={patient.id}
              patientDateOfBirth={patient.date_of_birth}
            />
          )}

          <DocumentViewer documentId={documentViewerId} onClose={() => setDocumentViewerId(null)} onChanged={bumpDocuments} />

          <AppointmentDialog
            appointment={appointment}
            from={tab}
            onClose={() => setAppointment(null)}
            onChanged={(changed) => {
              setAppointment(changed);
              void loadSummary();
            }}
          />

          <WalkInCheckInDialog
            open={walkInOpen}
            patientId={patient.id}
            providerId={canStartVisits ? user?.id : undefined}
            onClose={() => setWalkInOpen(false)}
            onDone={(booked) => {
              setWalkInOpen(false);
              void loadSummary();
              // 039 (MVP v1.35 §8 rule 22): a walk-in whose consultation is due waits at the desk to pay first.
              const done = booked.status === 'awaiting_payment' ? 'patient_profile.walk_in_checkin.done_awaiting' : 'patient_profile.walk_in_checkin.done';
              toast.show({ variant: 'success', message: t(done, { time: fmt(booked.start_time) }) });
            }}
            onPay={(invoice, booked) => setPayment({
              invoiceId: invoice.id,
              ticketVisit: { ticketNumber: booked.ticket_number, room: booked.room?.name },
            })}
          />
          {payment && (
            <PaymentDialog
              open
              {...payment}
              onClose={() => {
                setPayment(null);
                void loadSummary();
              }}
            />
          )}

          <PlanFormDialog open={planDialogOpen} patientId={patient.id} onClose={() => setPlanDialogOpen(false)} onSaved={() => setPlanDialogOpen(false)} />

          <CoverageDialog
            open={coverageOpen}
            patient={{ id: patient.id, name: personNames(patient, i18n.language).primary, national_id: patient.national_id, national_id_type: patient.national_id_type }}
            onClose={() => setCoverageOpen(false)}
            onSaved={() => void loadSummary()}
          />

          <ExaminerDialog
            open={perioExam.examinerOpen}
            busy={perioExam.creating}
            error={perioExam.examinerOpen ? perioExam.error : null}
            onClose={perioExam.closeExaminer}
            onStart={(examinerId) => void perioExam.start(examinerId)}
          />

          {messageOpen && (
            <SendMessageDialog open patient={{ id: patient.id, name: personNames(patient, i18n.language).primary }} onClose={() => setMessageOpen(false)} />
          )}
        </div>
      </MessagesRefreshContext.Provider>
    </DocumentsRefreshContext.Provider>
  );
}
