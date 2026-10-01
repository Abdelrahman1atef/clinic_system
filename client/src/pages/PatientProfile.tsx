import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, Calendar, CalendarPlus, ClipboardList, FileText, Mail, Phone, Pill, ShieldAlert, Tag, User, UserPen, Wallet } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFormatTime } from '../utils/time';
import * as patientsApi from '../api/patients';
import * as encountersApi from '../api/encounters';
import * as appointmentsApi from '../api/appointments';
import { providerName } from '../api/providers';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { startVisitFromAppointment } from '../components/encounters/startVisit';
import { WalkInCheckInDialog } from '../components/appointments/WalkInCheckInDialog';
import { ageParts, localToday } from '../utils/date';
import DentalChartSection from '../components/dental/DentalChartSection';
import { PlanFormDialog } from '../components/treatment-plans/PlanFormDialog';
import { PatientPlansSection } from '../components/treatment-plans/PatientPlansSection';
import { PatientPerioSection } from '../components/perio/PatientPerioSection';
import { PatientDocumentsSection } from '../components/documents/PatientDocumentsSection';
import { DocumentUploadDialog } from '../components/documents/DocumentUploadDialog';
import { ACCEPT } from '../components/documents/documents';
import { DocumentViewer } from '../components/documents/DocumentViewer';
import { DocumentsRefreshContext } from '../components/documents/documents-refresh';
import ProfileSectionBar, { type ProfileSection } from '../components/patients/ProfileSectionBar';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  DetailCard,
  FileTrigger,
  Modal,
  DetailRow,
  EmptyState,
  SegmentedControl,
  Skeleton,
  StatCard,
  StatsGrid,
  Timeline,
  TimelineItem,
  useToast,
  type TimelineMarker,
} from '../components/ui';

const markerFor = (status: string): TimelineMarker => {
  switch (status) {
    case 'completed':
    case 'create':
      return 'success';
    case 'scheduled':
    case 'confirmed':
    case 'update':
    case 'read':
      return 'info';
    case 'cancelled':
    case 'no_show':
    case 'delete':
      return 'danger';
    default:
      return 'warning';
  }
};

const badgeVariant = (marker: TimelineMarker) => (marker === 'danger' ? 'danger' : marker === 'success' ? 'success' : marker === 'warning' ? 'warning' : 'info');

const STATUS_NAMESPACE: Record<string, string> = {
  appointment: 'appointments.statuses',
  encounter: 'encounters.statuses',
  treatment_plan: 'treatment_plan.status',
  audit: 'audit.actions',
  document: 'documents.categories',
  perio_exam: 'perio.exam.status',
};

const statusLabel = (t: (key: string, options?: Record<string, unknown>) => string, type: string, status: string) => {
  const namespace = STATUS_NAMESPACE[type];
  return namespace ? t(`${namespace}.${status}`, { defaultValue: status }) : status;
};

export default function PatientProfile() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  const { can, isProvider } = usePermissions();
  const { user } = useAuth();
  const [patient, setPatient] = useState<patientsApi.Patient | null>(null);
  // 013 B009-7: the patient's appointment with this provider today that is waiting for its visit.
  const [waitingAppointment, setWaitingAppointment] = useState<appointmentsApi.Appointment | null>(null);
  const [startingVisit, setStartingVisit] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [visitError, setVisitError] = useState<string | null>(null);
  const [planDialogOpen, setPlanDialogOpen] = useState(false);
  const [walkInOpen, setWalkInOpen] = useState(false);
  const toast = useToast();
  const [documentViewerId, setDocumentViewerId] = useState<string | null>(null);
  // 014 P5 (S012-1): *Upload document* opens the file picker straight away.
  const [uploadFiles, setUploadFiles] = useState<File[] | null>(null);
  // 013 B012-7: every documents view on this profile shares one change signal (the timeline reloads on it too).
  const [documentsVersion, setDocumentsVersion] = useState(0);
  const bumpDocuments = useCallback(() => setDocumentsVersion((v) => v + 1), []);
  const documentsRefresh = useMemo(() => ({ version: documentsVersion, bump: bumpDocuments }), [documentsVersion, bumpDocuments]);
  const [timeline, setTimelineData] = useState<patientsApi.Timeline | null>(null);
  const [balance, setBalance] = useState<patientsApi.Balance | null>(null);
  const [typeFilter, setTypeFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTimeline = useCallback(
    (types?: string) => {
      if (!id) return;
      patientsApi.timeline(id, types ? { types: [types] } : {}).then(setTimelineData).catch(() => setTimelineData(null));
    },
    [id]
  );

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    Promise.all([patientsApi.get(id), patientsApi.balance(id)])
      .then(([p, b]) => {
        setPatient(p);
        setBalance(b);
      })
      .catch((err: unknown) => setError(isApiError(err) && err.status !== 404 ? err.message : null))
      .finally(() => setLoading(false));
    loadTimeline();
  }, [id, loadTimeline]);

  const canStartVisits = isProvider && can('encounters', 'create');
  const canSeeAppointments = can('appointments', 'read');

  useEffect(() => {
    if (!id || !user || !canStartVisits || !canSeeAppointments) {
      setWaitingAppointment(null);
      return;
    }
    let cancelled = false;
    appointmentsApi
      .list({ patient_id: id, provider_id: user.id, date: localToday() })
      .then((r) => {
        if (!cancelled) setWaitingAppointment(r.items.find((a) => a.status === 'checked_in' || a.status === 'in_progress') ?? null);
      })
      .catch(() => {
        if (!cancelled) setWaitingAppointment(null);
      });
    return () => {
      cancelled = true;
    };
  }, [id, user, canStartVisits, canSeeAppointments]);

  const startVisit = async (run: () => Promise<string>) => {
    setStartingVisit(true);
    setVisitError(null);
    try {
      navigate(`/encounters/${await run()}`);
    } catch (err) {
      setVisitError(isApiError(err) ? err.message || t('errors.unexpected') : t('errors.unexpected'));
      setStartingVisit(false);
    }
  };

  useEffect(() => {
    if (documentsVersion > 0) loadTimeline(typeFilter || undefined);
    // Only a documents change triggers this; the type filter reloads on its own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentsVersion]);

  const handleTypeChange = (value: string) => {
    setTypeFilter(value);
    loadTimeline(value || undefined);
  };

  // 014 R3 (S008-9): the section bar lists the sections this user may see, in page order.
  const sections = useMemo<ProfileSection[]>(() => {
    const list: ProfileSection[] = [
      { id: 'overview', label: t('patient_profile.section_overview') },
    ];
    if (can('treatment_plans', 'read')) list.push({ id: 'plans', label: t('patient_profile.section_plans') });
    if (can('dental_chart', 'read')) list.push({ id: 'chart', label: t('patient_profile.section_chart') });
    if (can('perio_chart', 'read')) list.push({ id: 'perio', label: t('patient_profile.section_perio') });
    if (can('documents', 'read') || can('documents', 'upload')) list.push({ id: 'documents', label: t('patient_profile.section_documents') });
    return list;
  }, [t, can]);

  const alerts = useMemo(() => {
    if (!patient) return [];
    const list: { key: string; icon: ReactNode; items?: string[] }[] = [];
    if (patient.allergies?.length) list.push({ key: 'patient_profile.alert_allergies', icon: <AlertTriangle />, items: patient.allergies });
    if (patient.chronic_conditions?.length) list.push({ key: 'patient_profile.alert_chronic', icon: <ShieldAlert />, items: patient.chronic_conditions });
    if (patient.current_medications?.length) list.push({ key: 'patient_profile.alert_medications', icon: <Pill />, items: patient.current_medications });
    return list;
  }, [patient]);

  if (loading) {
    return (
      <div className="space-y-ds-4">
        <span className="sr-only">{t('common.loading')}</span>
        <Skeleton variant="block" />
        <Skeleton variant="block" />
      </div>
    );
  }
  if (error) return <Alert variant="error">{error}</Alert>;
  if (!patient) return <EmptyState icon={<User />} title={t('patient_profile.not_found')} />;

  const fullName = [patient.first_name, patient.middle_name, patient.last_name].filter(Boolean).join(' ');
  const age = patient.date_of_birth ? ageParts(patient.date_of_birth) : null;
  const ageText = age
    ? [t('patient_profile.age_years', { count: age.years }), t('patient_profile.age_months', { count: age.months }), t('patient_profile.age_days', { count: age.days })].join(t('patient_profile.age_sep'))
    : t('patient_profile.na');
  const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(i18n.language === 'ar' ? 'ar-SA' : 'en-GB');
  const money = (value: number) => `${value.toFixed(2)} ${balance?.currency ?? ''}`.trim();

  return (
    <DocumentsRefreshContext.Provider value={documentsRefresh}>
    <div>
      <ProfileSectionBar sections={sections} />

      <div id="overview" className="scroll-mt-[72px]">
      {patient.no_show_flag && (
        <Alert variant="warning" className="mb-ds-5">
          {t('patient_profile.no_show_warning')}
        </Alert>
      )}

      {alerts.map((alert) => (
        <Alert key={alert.key} variant="error" className="mb-ds-5" icon={alert.icon}>
          <span className="font-semibold">{t(alert.key)}: </span>
          {alert.items?.join(', ')}
        </Alert>
      ))}

      <div className="grid gap-ds-6 md:grid-cols-3">
        <div className="md:col-span-2">
          <DetailCard>
            <div className="flex flex-col items-center gap-ds-3 text-center md:col-span-2">
              <Avatar name={fullName} size="lg" gender={patient.gender} />
              <p className="flex items-center gap-ds-3 text-lg">
                <span className="font-semibold text-text">{fullName}</span>
                <span aria-hidden="true" className="h-5 w-px bg-border" />
                <span className="text-md text-text-secondary tabular-nums" dir="ltr">{patient.patient_number}</span>
              </p>
            </div>
            <DetailRow label={t('add_patient.phone')} icon={<Phone />} value={<span dir="ltr">{patient.phone}</span>} />
            <DetailRow label={t('add_patient.email')} icon={<Mail />} value={patient.email || t('patient_profile.na')} />
            <DetailRow
              label={t('patient_profile.age')}
              icon={<Calendar />}
              value={ageText}
            />
            <DetailRow
              label={t('add_patient.dob')}
              icon={<Calendar />}
              value={patient.date_of_birth ? dateFmt(patient.date_of_birth) : t('patient_profile.na')}
            />
            <DetailRow
              label={t('patient_profile.last_visit')}
              icon={<Calendar />}
              value={patient.last_visit_date ? dateFmt(patient.last_visit_date) : t('patient_profile.na')}
            />
            <DetailRow
              label={t('patient_profile.tags')}
              icon={<Tag />}
              full
              value={
                patient.tags?.length ? (
                  <div className="flex flex-wrap gap-ds-1">
                    {patient.tags.map((tag) => (
                      <Badge key={tag}>{tag}</Badge>
                    ))}
                  </div>
                ) : (
                  <span className="text-text-faint">{t('patient_profile.no_tags')}</span>
                )
              }
            />
          </DetailCard>
        </div>

        <div className="md:col-span-1">
          <DetailCard title={t('patient_profile.quick_actions')}>
            <div className="flex flex-col gap-ds-2 md:col-span-2">
              <Button variant="secondary" onClick={() => setTimelineOpen(true)}>
                <Calendar className="h-4 w-4" aria-hidden="true" />
                {t('patient_profile.timeline')}
              </Button>
              <Button onClick={() => navigate('/appointments', { state: { bookPatient: patient } })}>
                <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                {t('patient_profile.book_appointment')}
              </Button>
              {can('patients', 'update') && (
                <Button variant="secondary" onClick={() => navigate(`/patients/${patient.id}/edit`)}>
                  <UserPen className="h-4 w-4" aria-hidden="true" />
                  {t('patient_profile.edit_patient')}
                </Button>
              )}
              {/* 013 B009-6 / B009-7: visits are started by providers; a patient checked in to this provider today
                  is started from that appointment, so it is completed with the visit. */}
              {canStartVisits && (
                <>
                  {waitingAppointment && (
                    <div className="rounded-sm border border-border bg-bg p-ds-3" data-testid="todays-appointment">
                      <p className="mb-ds-2 text-sm text-text-secondary">
                        {t('patient_profile.todays_appointment', {
                          status: t(`appointments.statuses.${waitingAppointment.status}`),
                          time: fmt(waitingAppointment.start_time),
                          provider: providerName(waitingAppointment.provider, i18n.language),
                        })}
                      </p>
                      <Button className="w-full" isLoading={startingVisit} onClick={() => startVisit(() => startVisitFromAppointment(waitingAppointment.id))}>
                        <FileText className="h-4 w-4" aria-hidden="true" />
                        {t('appointments.actions.start_visit')}
                      </Button>
                    </div>
                  )}
                  <Button
                    variant="secondary"
                    isLoading={startingVisit}
                    onClick={() => startVisit(async () => (await encountersApi.create({ patient_id: patient.id })).id)}
                  >
                    <FileText className="h-4 w-4" aria-hidden="true" />
                    {t('patient_profile.walk_in_visit')}
                  </Button>
                  {visitError && (
                    <Alert variant="error" onDismiss={() => setVisitError(null)}>
                      {visitError}
                    </Alert>
                  )}
                </>
              )}
              {/* Front desk: a walk-in is booked into today's next free slot and checked in; the provider opens the visit from it. */}
              {!canStartVisits && can('appointments', 'create') && can('appointments', 'update') && patient.status === 'active' && (
                <Button variant="secondary" onClick={() => setWalkInOpen(true)}>
                  <FileText className="h-4 w-4" aria-hidden="true" />
                  {t('patient_profile.walk_in_checkin.button')}
                </Button>
              )}
              {can('documents', 'upload') && (
                <FileTrigger name="profile-upload-document" variant="secondary" size="md" accept={ACCEPT} multiple onFiles={setUploadFiles}>
                  <FileText className="h-4 w-4" aria-hidden="true" />
                  {t('patient_profile.upload_document')}
                </FileTrigger>
              )}
              {can('treatment_plans', 'write') && (
                <Button variant="secondary" onClick={() => setPlanDialogOpen(true)}>
                  <ClipboardList className="h-4 w-4" aria-hidden="true" />
                  {t('treatment_plan.actions.new')}
                </Button>
              )}
              <Button variant="secondary" disabled title={t('patient_profile.coming_soon', { module: t('patient_profile.module_billing') })}>
                <Wallet className="h-4 w-4" aria-hidden="true" />
                {t('patient_profile.record_payment')}
              </Button>
            </div>
          </DetailCard>
        </div>

      </div>
      </div>

      {can('treatment_plans', 'read') && (
        <div id="plans" className="mt-ds-6 scroll-mt-[72px]">
          <PatientPlansSection patientId={patient.id} onNewPlan={() => setPlanDialogOpen(true)} />
        </div>
      )}

      {can('dental_chart', 'read') && (
        <div id="chart" className="mt-ds-6 scroll-mt-[72px]">
          <DentalChartSection patientId={patient.id} allowPlan patientDateOfBirth={patient.date_of_birth} />
        </div>
      )}

      {can('perio_chart', 'read') && (
        <div id="perio" className="mt-ds-6 scroll-mt-[72px]">
          <PatientPerioSection patientId={patient.id} />
        </div>
      )}

      {(can('documents', 'read') || can('documents', 'upload')) && (
        <div id="documents" className="mt-ds-6 scroll-mt-[72px]">
          <PatientDocumentsSection patientId={patient.id} />
        </div>
      )}

      {/* 014 R3: billing placeholders leave the first row until billing (016) fills them. */}
      <StatsGrid className="mt-ds-6 md:grid-cols-3 xl:grid-cols-3">
        <StatCard label={t('patient_profile.total_billed')} value={balance ? money(balance.total_billed) : '—'} icon={<Wallet />} />
        <StatCard label={t('patient_profile.total_paid')} value={balance ? money(balance.total_paid) : '—'} icon={<Wallet />} iconVariant="green" />
        <StatCard label={t('patient_profile.outstanding')} value={balance ? money(balance.outstanding) : '—'} icon={<Wallet />} iconVariant="amber" />
      </StatsGrid>

      <Modal open={timelineOpen} onClose={() => setTimelineOpen(false)} title={t('patient_profile.timeline')} size="lg">
          <div className="space-y-ds-4">
            {/* 014 P2 (S008-7): the type filter is one click. */}
            <div>
              <SegmentedControl
                name="timeline_type"
                aria-label={t('patient_profile.filter_type')}
                wrap
                value={typeFilter}
                onChange={(value) => handleTypeChange(value ?? '')}
                options={[
                  { value: '', label: t('patient_profile.all_types') },
                  ...(timeline?.types ?? []).map((type) => ({ value: type, label: t(`patient_profile.type_${type}`, { defaultValue: type }) })),
                ]}
              />
            </div>
            <div>
              {!timeline?.items.length ? (
                <EmptyState icon={<Calendar />} title={t('patient_profile.no_timeline')} className="py-ds-6" />
              ) : (
                <Timeline className="max-h-[420px] overflow-y-auto pe-ds-2">
                  {timeline.items.map((item) => {
                    const marker = markerFor(item.status);
                    // 017 R10: a visit with diagnoses shows them in its title (the Arabic names in Arabic).
                    const params = item.title_params ?? {};
                    const withDiagnoses = item.title_key === 'timeline.encounter' && !!params.diagnoses;
                    const titleText = withDiagnoses
                      ? t('timeline.encounter_with_diagnoses', { ...params, diagnoses: i18n.language.startsWith('ar') && params.diagnoses_ar ? params.diagnoses_ar : params.diagnoses })
                      : t(item.title_key, params);
                    return (
                      <TimelineItem key={item.id} marker={marker} date={dateFmt(item.date)} title={titleText}>
                        {item.type === 'encounter' && item.ref ? (
                          <Button variant="ghost" size="sm" className="h-auto p-0 font-normal text-primary underline-offset-2 hover:underline" onClick={() => navigate(`/encounters/${item.ref!.id}`)}>
                            {item.description || titleText}
                          </Button>
                        ) : item.type === 'treatment_plan' && item.ref ? (
                          <Button variant="ghost" size="sm" className="h-auto p-0 font-normal text-primary underline-offset-2 hover:underline" onClick={() => navigate(`/treatment-plans/${item.ref!.id}`)}>
                            {t('patient_profile.open')}
                          </Button>
                        ) : item.type === 'perio_exam' && item.ref ? (
                          <Button variant="ghost" size="sm" className="h-auto p-0 font-normal text-primary underline-offset-2 hover:underline" onClick={() => navigate(`/patients/${patient.id}/perio/${item.ref!.id}`)}>
                            {t('patient_profile.open')}
                          </Button>
                        ) : item.type === 'document' && item.ref ? (
                          <Button variant="ghost" size="sm" className="h-auto p-0 font-normal text-primary underline-offset-2 hover:underline" onClick={() => setDocumentViewerId(item.ref!.id)}>
                            {t('patient_profile.open')}
                          </Button>
                        ) : (
                          item.description && <span>{item.description}</span>
                        )}
                        <Badge className="ms-ds-2" variant={badgeVariant(marker)}>
                          {statusLabel(t, item.type, item.status)}
                        </Badge>
                      </TimelineItem>
                    );
                  })}
                </Timeline>
              )}
            </div>
          </div>
      </Modal>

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

      <DocumentViewer
        documentId={documentViewerId}
        onClose={() => setDocumentViewerId(null)}
        onChanged={bumpDocuments}
      />

      <WalkInCheckInDialog
        open={walkInOpen}
        patientId={patient.id}
        onClose={() => setWalkInOpen(false)}
        onDone={(appointment) => {
          setWalkInOpen(false);
          toast.show({ variant: 'success', message: t('patient_profile.walk_in_checkin.done', { time: fmt(appointment.start_time) }) });
        }}
      />

      <PlanFormDialog
        open={planDialogOpen}
        patientId={patient.id}
        onClose={() => setPlanDialogOpen(false)}
        onSaved={() => setPlanDialogOpen(false)}
      />
    </div>
    </DocumentsRefreshContext.Provider>
  );
}
