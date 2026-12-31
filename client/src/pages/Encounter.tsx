import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { personNames } from '../utils/names';
import { providerName } from '../api/providers';
import {
  Activity, ArrowLeft, Ban, CheckCircle2, ClipboardCheck, ClipboardList, History, Paperclip, Pill, Receipt, RefreshCw, RotateCcw, ScanFace, Send, Smile,
  Stethoscope, Syringe, XCircle,
} from 'lucide-react';
import { prescriptionsApi, type VisitPrescriptions } from '../api/prescriptions';
import { doseLine, drugLine } from '../components/prescriptions/labels';
import * as encountersApi from '../api/encounters';
import * as treatmentPlansApi from '../api/treatment-plans';
import * as patientsApi from '../api/patients';
import * as perioApi from '../api/perio';
import * as appointmentsApi from '../api/appointments';
import * as invoicesApi from '../api/invoices';
import type { Tooth } from '../api/dental';
import type { DocumentDto } from '../api/documents';
import type { Intake } from '../api/intake';
import { isApiError, isStaleWrite } from '../api/client';
import { useToothLabelMode } from '../hooks/useToothLabelMode';
import { StaleVisitNotice } from '../components/encounters/StaleVisitNotice';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { useEntitlements } from '../hooks/useEntitlements';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { EncounterFindingsCard } from '../components/encounters/findings/EncounterFindingsCard';
import { ProcedureDialog } from '../components/encounters/ProcedureDialog';
import { FollowUpCard } from '../components/encounters/FollowUpCard';
import { VisitSummaryCard } from '../components/encounters/VisitSummaryCard';
import { NextStepsPanel } from '../components/encounters/NextStepsPanel';
import { clearJustCompleted, markJustCompleted, readJustCompleted } from '../components/encounters/justCompleted';
import { isFollowUpBooked } from '../components/encounters/summaryWarnings';
import { VisitCategoryBadge } from '../components/encounters/VisitCategoryBadge';
import { providerVisitCategory } from '../components/encounters/visitCategory';
import { missingForServices } from '../components/encounters/visitRecord';
import { VisitContextCards } from '../components/encounters/VisitContextCards';
import { VisitAllergiesCard } from '../components/encounters/VisitAllergiesCard';
import { EncounterIntakeCard } from '../components/intake/EncounterIntakeCard';
import { canRecordInVisit, summaryLine as intakeSummaryLine } from '../components/intake/intake';
import { PatientStrip } from '../components/patients/PatientStrip';
import { backLink } from '../components/patients/backLink';
import { INVOICE_STATUS_VARIANT, invoicePath, warningKey } from '../components/billing/status';
import { noChargeLabel, visitBillingState } from '../components/billing/visitBilling';
import { NoChargeDialog } from '../components/billing/NoChargeDialog';
import { VisitStatementOverview } from '../components/billing/VisitStatementOverview';
import { BILLING_ACTIVITY_EVENT } from '../components/appointments/clinicActivity';
import { VisitStatementButton } from '../components/billing/VisitStatementButton';
import { EncounterPerioCard } from '../components/perio/EncounterPerioCard';
import { AppointmentDialog } from '../components/appointments/AppointmentDialog';
import { visitSteps, type StepId } from '../components/encounters/visitSteps';
import DentalChartSection from '../components/dental/DentalChartSection';
import type { InitialTooth } from '../components/dental/work';
import { PlanFormDialog } from '../components/treatment-plans/PlanFormDialog';
import { EncounterPlansCard } from '../components/treatment-plans/EncounterPlansCard';
import { VisitSessionControl } from '../components/treatment-plans/VisitSessionControl';
import { EncounterDocumentsCard } from '../components/documents/EncounterDocumentsCard';
import { VisitHeader } from '../components/encounters/VisitHeader';
import { VisitPanelBar, type VisitPanel } from '../components/encounters/VisitPanelBar';
import { PatientVisitHistory } from '../components/encounters/PatientVisitHistory';
import { VisitServicesCard, procedureTeethOf } from '../components/encounters/VisitServicesCard';
import { printLabelMode } from '../components/dental/teeth';
import { useCurrency } from '../hooks/useCurrency';
import { dateLocale } from '../utils/date';
import { exportErrorMessage } from '../utils/exportError';
import { ReportMenu } from '../components/reports/ReportMenu';
import type { VisitReportInput } from '../reports/builders';
import UnsavedChangesPrompt from '../components/UnsavedChangesPrompt';
import { DocumentsRefreshProvider } from '../components/documents/DocumentsRefresh';
import { ACCEPT } from '../components/documents/documents';
import { SuggestedTextarea } from '../components/text-suggestions/SuggestedTextarea';
import {
  Alert, Badge, Button, Card, FileTrigger, EmptyState, Modal, PageHeader, Skeleton, Toggle, cn, useToast, type BadgeVariant,
} from '../components/ui';
import { EditedMark } from '../components/encounters/EditedMark';
import { ClosedEmptyMark } from '../components/encounters/ClosedEmptyMark';
import { visitDocumentsApi, type VisitDocument } from '../api/visit-documents';
import { VisitDocumentDialogs } from '../components/visit-documents/VisitDocumentDialogs';
import { DocumentsMenu } from '../components/visit-documents/DocumentsMenu';
import { EmergencyTakeoverAction } from '../components/care-episodes/EmergencyTakeoverAction';
import type { DocumentKind } from '../components/visit-documents/visitDocuments';

const STATUS_VARIANT: Record<encountersApi.EncounterStatus, BadgeVariant> = { in_progress: 'info', completed: 'success', cancelled: 'danger' };

/** Replace the row with the same id, or append it (the server orders both lists by creation — 013 B009-3). */
const upsertById = <T extends { id: string }>(rows: T[], row: T) =>
  rows.some((r) => r.id === row.id) ? rows.map((r) => (r.id === row.id ? row : r)) : [...rows, row];

const notesOf = (e: encountersApi.EncounterDetail) => ({ chief_complaint: e.chief_complaint ?? '', clinical_notes: e.clinical_notes ?? '', examination_notes: e.examination_notes ?? '' });
const NOTES_SAVE_DELAY_MS = 2000;
const sameText = (typed: string, saved: string) => typed.trim() === saved.trim();
/** Reception walk 2026-10-19: the visit's sections, in the order of the button bar. */
// 038 (MVP v1.34 §27.3 DM9): a clinic holding Dermatology gets the *Skin* step (the body map) after the chart.
// Owner 2026-10-23: *Earlier visits* is a section of the bar too (first — the patient's history before this visit's work).
// 051 (MVP v1.49 §9 rule 16): *Visits* (every visit, this one too) and one *Diagnosis* section — intake, complaint, signs and
// symptoms, notes, diagnoses — in place of *Complaint and notes* and *Diagnosis* (findings).
// 053 (MVP v1.51 §9 rule 16, §28): *Prescription* right after *Diagnosis* — count = prescriptions not cancelled, marked once one is issued.
type PanelId = StepId | 'history' | 'prescription' | 'skin' | 'perio' | 'documents';
const PANEL_ORDER: readonly PanelId[] = ['history', 'diagnosis', 'prescription', 'procedures', 'chart', 'skin', 'perio', 'plan', 'documents', 'summary'];
/** 051: the former sections' addresses (`?panel=complaint`, `?panel=findings`) open *Diagnosis*. */
const PANEL_ALIASES: Readonly<Record<string, PanelId>> = { complaint: 'diagnosis', findings: 'diagnosis' };
const PANEL_ICONS: Record<PanelId, ReactNode> = {
  history: <History className="h-5 w-5" />,
  diagnosis: <ClipboardCheck className="h-5 w-5" />,
  prescription: <Pill className="h-5 w-5" />,
  procedures: <Syringe className="h-5 w-5" />,
  chart: <Smile className="h-5 w-5" />,
  skin: <ScanFace className="h-5 w-5" />,
  perio: <Activity className="h-5 w-5" />,
  plan: <ClipboardList className="h-5 w-5" />,
  documents: <Paperclip className="h-5 w-5" />,
  summary: <CheckCircle2 className="h-5 w-5" />,
};
/** 038: the skin record is its own chunk — dental clinics never download it. */
const SkinWorkspace = lazy(() => import('../components/derm/SkinWorkspace'));
/** 053 (SC-007): the prescription editor is its own chunk too (the PDF is lazier still — only when printed). */
const PrescriptionPanel = lazy(() => import('../components/prescriptions/PrescriptionPanel'));
/** 053 phase 1b (RX17): *Send to patient* from Next steps — opened rarely, its own chunk. */
const PrescriptionSendDialog = lazy(() => import('../components/prescriptions/SendDialog'));
const isPanelId = (value: string | null): value is PanelId => !!value && (PANEL_ORDER as readonly string[]).includes(value);
const panelOf = (value: string | null): PanelId | null => (isPanelId(value) ? value : value ? (PANEL_ALIASES[value] ?? null) : null);
/** 075: the visit keeps diagnosis, signs and symptoms, and chronic conditions in their own cards. */
const SIGN_KINDS: readonly encountersApi.FindingKind[] = ['symptom', 'sign'];
const DIAGNOSIS_KINDS: readonly encountersApi.FindingKind[] = ['diagnosis'];
const CHRONIC_KINDS: readonly encountersApi.FindingKind[] = ['chronic_condition'];
const prefersReducedMotion = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const followUpOf = (e: encountersApi.EncounterDetail) => ({ follow_up_needed: e.follow_up_needed, follow_up_date: e.follow_up_date?.slice(0, 10) ?? '', follow_up_notes: e.follow_up_notes ?? '' });

export default function Encounter() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  // Reception walk 2026-10-19: the open section (`?panel=`); none chosen yet = the default for the visit's status.
  const [panelChoice, setPanelChoice] = useState<PanelId | null>(() => panelOf(searchParams.get('panel')));
  const selectPanel = (panel: PanelId) => {
    setPanelChoice(panel);
    const next = new URLSearchParams(searchParams);
    next.set('panel', panel);
    setSearchParams(next, { replace: true });
  };
  const { t, i18n } = useTranslation();
  const { currency } = useCurrency();
  // Date-only columns arrive as UTC midnight ISO strings; format them in UTC so no timezone shifts the day.
  const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language), { timeZone: 'UTC' });
  const { user } = useAuth();
  const { can, canFully, isProvider, withheldByPlan } = usePermissions();
  // 038 (SC-004): the visit's Skin step only in a clinic holding the dermatology module.
  const { hasModule } = useEntitlements();
  const canSkin = can('derm_chart', 'read') && hasModule('derm.chart');
  // 053 (MVP v1.51 §28 RX1): the *Prescription* section with Prescriptions Read — in a clinic holding the module, or for a visit
  // that already has prescriptions (records stay readable when the module is off).
  const canReadPrescriptions = can('prescriptions', 'read');
  const prescriptionsEntitled = hasModule('core.prescriptions');
  const [rx, setRx] = useState<VisitPrescriptions | null>(null);
  const [prescribeFor, setPrescribeFor] = useState<{ diagnosisId: string; nonce: number } | null>(null);
  // 053 phase 1b (RX17): the issued prescription *Send to patient* (Next steps) is open on.
  const [sendingRx, setSendingRx] = useState<{ id: string; number: string | null } | null>(null);
  // v1.63.14 (MVP §29 VD12): the *Documents* menu's dialog, and the visit's medical reports for the summary row (one read behind Visit Documents Read).
  const [documentDialog, setDocumentDialog] = useState<DocumentKind | null>(null);
  const [visitDocuments, setVisitDocuments] = useState<VisitDocument[] | null>(null);
  const [restAvailableFor, setRestAvailableFor] = useState<string | null>(null);
  const [visitDocumentsVersion, setVisitDocumentsVersion] = useState(0);
  const canReadVisitDocuments = can('visit_documents', 'read');
  const toast = useToast();
  const form = useFieldErrors();
  // Audit CLN-06: the tooth notation the user reads in; the visit report prints it (Palmer as FDI).
  const [labelMode] = useToothLabelMode();

  const [encounter, setEncounter] = useState<encountersApi.EncounterDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState({ chief_complaint: '', clinical_notes: '', examination_notes: '' });
  const [followUp, setFollowUp] = useState({ follow_up_needed: false, follow_up_date: '', follow_up_notes: '' });
  // F-024: *Follow-up saved* is said beside the Save button for a few seconds, not as a toast over *Complete visit*
  const [followUpSaved, setFollowUpSaved] = useState(false);
  useEffect(() => {
    if (!followUpSaved) return undefined;
    const timer = setTimeout(() => setFollowUpSaved(false), 4000);
    return () => clearTimeout(timer);
  }, [followUpSaved]);
  const [busy, setBusy] = useState(false);
  const [notesSaveFailed, setNotesSaveFailed] = useState(false);
  const [writeDeniedFor, setWriteDeniedFor] = useState<string | null>(null);
  // Audit CLN-04: the notes save was refused (409) because another tab or user changed the visit - the typed text stays; *Reload the visit* shows theirs.
  const [stale, setStale] = useState<'stale' | 'reloaded' | null>(null);
  /** Which write the notice is about: the notes (compared field by field) or another write on the visit (*Treatment finished*, the plan link). */
  const [staleKind, setStaleKind] = useState<'notes' | 'visit'>('notes');
  const [latest, setLatest] = useState<encountersApi.EncounterDetail | null>(null);
  // 021 US20: *Treatment finished* is saved on its own (no other draft is touched).
  const [caseBusy, setCaseBusy] = useState(false);

  const [procedureDialog, setProcedureDialog] = useState<{ open: boolean; item: encountersApi.Procedure | null; planned?: treatmentPlansApi.PlannedProcedureView }>({ open: false, item: null });
  // 018 R4: the chart is inline — `chartVersion` reloads its teeth in place after a save that changes it.
  const [chartVersion, setChartVersion] = useState(0);
  const [teeth, setTeeth] = useState<Tooth[]>([]);
  const [documents, setDocuments] = useState<DocumentDto[]>([]);
  // *Mark chart reviewed* (§9 rule 16): page session only, reset with the visit.
  const [chartReviewed, setChartReviewed] = useState(false);
  const [historyCount, setHistoryCount] = useState(0);
  const [startingPerio, setStartingPerio] = useState(false);
  const [upcoming, setUpcoming] = useState<patientsApi.Appointment[] | null>(null);
  // 020: the visit's intake, loaded by the card in *Diagnosis* and repeated in the summary (064: no longer in the strip).
  const [intake, setIntake] = useState<Intake | null>(null);
  // 021 FR-027/FR-028: the periodontal exams linked to this visit, reported by the Chart step's perio card.
  const [linkedExams, setLinkedExams] = useState<perioApi.PerioExamRow[]>([]);
  // 021 FR-026: the appointment opened from the strip.
  const [openedAppointment, setOpenedAppointment] = useState<appointmentsApi.Appointment | null>(null);
  // 021 FR-030 (research R11): the visit completed a moment ago in this tab — kept through a reload, cleared on leave.
  const [completedId, setCompletedId] = useState<string | null>(() => {
    const stored = readJustCompleted();
    return stored && stored === id ? stored : null;
  });
  // 022 US2: the visit's live invoice on a completed visit (`null` = none, `undefined` = not known / not readable) and the id the completion just returned.
  const [visitInvoice, setVisitInvoice] = useState<invoicesApi.InvoiceSummary | null | undefined>(undefined);
  const [completionInvoiceId, setCompletionInvoiceId] = useState<string | null>(null);
  // MVP v1.17 §12 rule 27: the billing state the completion (or a waiver) just answered, ahead of the visit's own invoice lookup.
  const [answeredBilling, setAnsweredBilling] = useState<invoicesApi.VisitBillingState | null>(null);
  const [noChargeOpen, setNoChargeOpen] = useState(false);
  const [invoiceBusy, setInvoiceBusy] = useState(false);
  // 015 R13: *Treat* on a chart condition hands its tooth, surfaces and kind to the procedure dialog.
  const [treatTooth, setTreatTooth] = useState<InitialTooth | null>(null);
  const [attachFiles, setAttachFiles] = useState<File[] | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [confirmAction, setConfirmAction] = useState<'complete' | 'reopen' | null>(null);
  // Audit T2-4 (D21): why a completed visit is reopened (3-300 characters).
  const [reopenReason, setReopenReason] = useState('');
  // #538: a visit with nothing recorded closes only with a reason - the server asks for it, and the dialog asks here.
  const [emptyClose, setEmptyClose] = useState(false);
  const [emptyCloseReason, setEmptyCloseReason] = useState('');
  const [removeDiagnosisId, setRemoveDiagnosisId] = useState<string | null>(null);
  const [removeDiagnosisFeedback, setRemoveDiagnosisFeedback] = useState<{ variant: 'success' | 'error'; message: string } | null>(null);
  const [planDialogOpen, setPlanDialogOpen] = useState(false);
  const [plans, setPlans] = useState<treatmentPlansApi.PlanSummary[]>([]);
  // Reloads the plans card after a procedure save (a link, a completion or a cancellation changes it).
  const [plansVersion, setPlansVersion] = useState(0);
  // Lets *Book follow-up* leave right after it saved, without the unsaved-changes prompt.
  const bypassGuard = useRef(false);
  // 051 (MVP v1.49 §9 rule 26): whether the clinic requires a diagnosis on every new service, and the earlier diagnoses a service
  // may name — read with the visit.
  const [diagnosisLinks, setDiagnosisLinks] = useState<{ required: boolean; earlier: encountersApi.EarlierDiagnosis[] }>({ required: false, earlier: [] });
  // v1.63.10 (MVP §9 rule 31): the clinic requires the consultation record before a new service.
  const [recordRequired, setRecordRequired] = useState(false);

  // 013 B009-1 / B009-3: the one full load. Later saves patch the page in place, so they can neither wipe
  // unsaved notes nor swap the page for a skeleton. Not keyed on `t` — a language switch keeps the drafts.
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoading(true);
    encountersApi
      .get(id)
      .then((data) => {
        if (cancelled) return;
        setEncounter(data);
        // 051: only the visit's own read carries these — later write answers (notes, follow-up) leave them out.
        setDiagnosisLinks({ required: !!data.services_need_diagnosis, earlier: data.earlier_diagnoses ?? [] });
        setRecordRequired(!!data.services_need_record);
        setNotes(notesOf(data));
        setNotesSaveFailed(false);
        setWriteDeniedFor(null);
        setFollowUp(followUpOf(data));
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(isApiError(err) ? err.message : i18n.t('errors.unexpected'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // Keyed on the visit only: `i18n` changes identity with the language, and a reload would drop the drafts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const canReadPlans = can('treatment_plans', 'read');

  useEffect(() => {
    if (!canReadPlans || !encounter) {
      setPlans([]);
      return;
    }
    treatmentPlansApi
      .listForPatient(encounter.patient.id)
      .then((r) => setPlans(r.items as treatmentPlansApi.PlanSummary[]))
      .catch(() => setPlans([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canReadPlans, encounter?.patient.id, plansVersion]);

  useEffect(() => {
    setChartReviewed(false);
    setTeeth([]);
    setDocuments([]);
    setIntake(null);
    setLinkedExams([]);
    setCompletionInvoiceId(null);
    setAnsweredBilling(null);
  }, [id]);

  // 021 FR-030: the mark lives while this visit is on screen; leaving it (or opening another visit) clears it.
  useEffect(() => {
    if (!id) return;
    if (completedId !== id) {
      const stored = readJustCompleted();
      if (stored && stored !== id) clearJustCompleted();
      return;
    }
    markJustCompleted(id);
    return () => clearJustCompleted();
  }, [completedId, id]);

  // 018 R6: does the patient already have an upcoming appointment for the follow-up? (summary warning; 021: also
  // whether *Next steps* still offers *Book follow-up* once the visit is completed)
  const patientId = encounter?.patient.id;
  const liveVisit = !!encounter && encounter.status !== 'cancelled';
  const followUpWanted = followUp.follow_up_needed;
  const canReadAppointments = can('appointments', 'read');
  useEffect(() => {
    if (!patientId || !liveVisit || !followUpWanted || !canReadAppointments) {
      setUpcoming(null);
      return;
    }
    let live = true;
    patientsApi
      .appointments(patientId, { take: 20 })
      .then((page) => live && setUpcoming(page.items))
      .catch(() => live && setUpcoming(null));
    return () => {
      live = false;
    };
  }, [patientId, liveVisit, followUpWanted, canReadAppointments]);

  const canReadInvoices = can('invoices', 'read');
  const [billingVersion, setBillingVersion] = useState(0);
  useEffect(() => {
    if (!canReadInvoices) return;
    const refreshBilling = () => setBillingVersion((version) => version + 1);
    window.addEventListener(BILLING_ACTIVITY_EVENT, refreshBilling);
    return () => window.removeEventListener(BILLING_ACTIVITY_EVENT, refreshBilling);
  }, [canReadInvoices]);
  const [outstandingPatient, setOutstandingPatient] = useState<string | null>(null);
  useEffect(() => {
    if (!patientId || !canReadInvoices) return;
    let current = true;
    const loadOutstanding = async () => {
      try {
        const result = await invoicesApi.outstandingFor(patientId);
        if (current) setOutstandingPatient(result?.total > 0 ? patientId : null);
      } catch {
        if (current) setOutstandingPatient(null);
      }
    };
    void loadOutstanding();
    return () => { current = false; };
  }, [patientId, canReadInvoices, billingVersion]);
  const visitCompleted = encounter?.status === 'completed';
  useEffect(() => {
    if (!id || !visitCompleted || !canReadInvoices) {
      setVisitInvoice(undefined);
      return;
    }
    let live = true;
    invoicesApi
      .list({ encounter_id: id, take: 5 })
      .then((page) => live && setVisitInvoice(page.items.find((i) => i.status !== 'cancelled') ?? null))
      .catch(() => live && setVisitInvoice(undefined));
    return () => {
      live = false;
    };
  }, [id, visitCompleted, canReadInvoices, billingVersion]);

  // Owner 2026-10-24 (MVP v1.38 §12 rule 35): the consultation, first among the visit's services — read again when the visit is
  // completed, invoiced or marked no charge.
  const [consultation, setConsultation] = useState<invoicesApi.VisitConsultation | null>(null);
  const noChargeNow = encounter?.no_charge_reason ?? null;
  const visitInvoiceId = visitInvoice?.id ?? null;
  useEffect(() => {
    if (!id || !canReadInvoices) {
      setConsultation(null);
      return;
    }
    let live = true;
    invoicesApi
      .visitConsultation(id)
      .then((c) => live && setConsultation(c))
      .catch(() => live && setConsultation(null));
    return () => {
      live = false;
    };
  }, [id, canReadInvoices, encounter?.status, encounter?.visit_category, encounter?.treatment_plan_id, noChargeNow, visitInvoiceId, completionInvoiceId, billingVersion]);

  // 052 (MVP v1.50 §12 rules 35, 38): the visit's services with the invoices that bill them — *Send insurance bill* only with a
  // coverage in force, the sent bill's chips, *Send again* and *Collected by* — read again after a send and whenever services change.
  const [billingInfo, setBillingInfo] = useState<invoicesApi.VisitBilling | null>(null);
  const [sendingBill, setSendingBill] = useState<invoicesApi.BillAs | null>(null);
  const procedureKey = encounter?.procedures.map((p) => `${p.id}:${p.status}:${p.total_price}`).join(',') ?? '';
  const visitCancelled = encounter?.status === 'cancelled';
  useEffect(() => {
    if (!id || !canReadInvoices || visitCancelled) {
      setBillingInfo(null);
      return;
    }
    let live = true;
    void (async () => {
      try {
        const info = await invoicesApi.visitBilling(id);
        if (live) setBillingInfo(info ?? null);
      } catch {
        if (live) setBillingInfo(null);
      }
    })();
    return () => {
      live = false;
    };
  }, [id, canReadInvoices, visitCancelled, encounter?.status, procedureKey, noChargeNow, visitInvoiceId, completionInvoiceId, billingVersion]);

  const canChart = can('dental_chart', 'read');

  // 053 (MVP v1.51 §28.3): the visit's prescriptions — read once with the visit (the section's mark and count, the summary line,
  // *Print prescription* in Next steps) and again when the visit's state changes. Phase 1b (RX14): and when the intake's weight is
  // saved (*Record weight* — a child's dose follows it).
  const intakeWeightKey = intake ? `${intake.weight ?? ''}@${intake.updated_at}` : '';
  useEffect(() => {
    if (!id || !canReadPrescriptions) {
      setRx(null);
      return;
    }
    let live = true;
    prescriptionsApi
      .forVisit(id)
      .then((data) => live && setRx(data))
      .catch(() => live && setRx(null));
    return () => {
      live = false;
    };
  }, [id, canReadPrescriptions, encounter?.status, intakeWeightKey]);

  useEffect(() => {
    if (!id || !canReadVisitDocuments) {
      setVisitDocuments(null);
      setRestAvailableFor(null);
      return;
    }
    let live = true;
    visitDocumentsApi
      .forEncounter(id)
      .then((data) => {
        if (!live) return;
        setVisitDocuments(data.documents);
        setRestAvailableFor(data.rest_available || data.documents.some((doc) => doc.kind === 'medical_rest_recommendation') ? id : null);
      })
      .catch(() => {
        if (!live) return;
        setVisitDocuments(null);
        setRestAvailableFor(null);
      });
    return () => {
      live = false;
    };
  }, [id, canReadVisitDocuments, visitDocumentsVersion]);

  const episodeAllowsUpdate = encounter?.episode_can_edit !== false && writeDeniedFor !== id;
  const canUpdate = can('encounters', 'update') && episodeAllowsUpdate;
  const savedNotes = encounter ? notesOf(encounter) : null;
  // Keep the local draft dirty even if a grant is revoked while this page is open; the user must still get the leave guard.
  const notesDirty = encounter?.status === 'in_progress' && savedNotes !== null
    && (Object.keys(savedNotes) as (keyof typeof notes)[]).some((key) => !sameText(notes[key], savedNotes[key]));
  const saveNotesAfterPause = useEffectEvent(() => {
    if (canUpdate && !loading && !error && encounter?.id === id && !busy && !caseBusy && !notesSaveFailed && !stale
      && !confirmAction && !cancelOpen && notesDirty) void saveNotes(true);
  });
  useEffect(() => {
    if (!canUpdate || loading || error || encounter?.id !== id || !notesDirty || busy || caseBusy || stale || notesSaveFailed || confirmAction || cancelOpen) return;
    const timer = setTimeout(saveNotesAfterPause, NOTES_SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [canUpdate, notes, notesDirty, busy, caseBusy, stale, notesSaveFailed, loading, error, encounter?.id, id, confirmAction, cancelOpen]);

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
  if (!encounter) return <EmptyState icon={<Stethoscope />} title={t('encounter.not_found')} />;

  const isOpen = encounter.status === 'in_progress';
  const isCompleted = encounter.status === 'completed';
  const canPerio = can('perio_chart', 'write');
  const canReadPerio = can('perio_chart', 'read');
  // 021 FR-029 (MVP v1.16 §9 rule 20): the follow-up stays editable and bookable after completion.
  const followUpEditable = encounter.status !== 'cancelled' && canUpdate;
  // 021 FR-032: *Back* returns where the visit was opened from (a hub tab, the Today board, or the visits list).
  const back = backLink(searchParams.get('from'), encounter.patient.id, { list: '/encounters' });
  const backLabel = back.kind === 'patient' ? t('visit.back.patient') : back.kind === 'today' ? t('visit.back.today') : t('encounter.back');

  // 019: a periodontal exam started from the visit is linked to it; it changes no step tick or summary figure.
  const startPerioExam = async () => {
    setStartingPerio(true);
    try {
      const exam = await perioApi.create(encounter.patient.id, { encounter_id: encounter.id, ...(isProvider ? {} : { examiner_id: encounter.provider.id }) });
      navigate(`/patients/${encounter.patient.id}/perio/${exam.id}`);
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
      setStartingPerio(false);
    }
  };
  const patientName = personNames(encounter.patient, i18n.language).primary;
  const hasClinicalAlerts = Object.values(encounter.patient.alerts).some(Boolean);

  // 013 B009-1 (MVP v1.5 §9 rule 10): what the doctor typed and has not saved yet.
  const savedFollowUp = followUpOf(encounter);
  // Tester note 2026-11-05: the server trims every text it stores, so the saved text never has the trailing space or line break the doctor (or a suggestion
  // inserted on a new line) left behind - compared as typed, such a note stayed "unsaved" for good and the leave prompt appeared after a successful save.
  // What would be stored is the trimmed text, so that is what is compared; what the person typed is left in the box untouched.
  const followUpDirty =
    encounter.status !== 'cancelled' &&
    (followUp.follow_up_needed !== savedFollowUp.follow_up_needed ||
      followUp.follow_up_date !== savedFollowUp.follow_up_date ||
      !sameText(followUp.follow_up_notes, savedFollowUp.follow_up_notes));

  const canBookFollowUp = encounter.status !== 'cancelled' && can('appointments', 'create') && (canUpdate || (!notesDirty && !followUpDirty));
  // Audit CLN-04: every visit write names the version of the visit as this page last read it.
  const version = (): { expected_updated_at?: string } => (encounter.updated_at ? { expected_updated_at: encounter.updated_at } : {});

  const followUpInput = (): encountersApi.UpdateInput => ({
    ...version(),
    follow_up_needed: followUp.follow_up_needed,
    follow_up_date: followUp.follow_up_needed ? followUp.follow_up_date || null : null,
    follow_up_notes: followUp.follow_up_notes || undefined,
  });

  /** 021 research R11: a completed visit's follow-up goes through `PUT /encounters/:id/follow-up` (nothing else reopens). */
  const saveFollowUpRequest = () =>
    isOpen
      ? encountersApi.update(encounter.id, followUpInput())
      : encountersApi.updateFollowUp(encounter.id, {
          ...version(),
          follow_up_needed: followUp.follow_up_needed,
          follow_up_date: followUp.follow_up_needed ? followUp.follow_up_date || null : null,
          follow_up_notes: followUp.follow_up_notes || null,
        });

  const handleWriteDenial = (err: unknown) => {
    if (isApiError(err) && (err.status === 403 || err.status === 404)) setWriteDeniedFor(encounter.id);
  };

  /** Saves pending notes and follow-up in one request; throws when the save is refused. */
  const flushPending = async () => {
    if (!notesDirty && !followUpDirty) return;
    if (!canUpdate) throw new Error(t('encounter.notes_unsaved_authority_warning'));
    const updated = notesDirty
      ? await encountersApi.update(encounter.id, { ...notes, ...version(), ...(followUpDirty ? followUpInput() : {}) })
      : await saveFollowUpRequest();
    setEncounter(updated);
  };

  /** Audit CLN-04: takes the visit as it stands now (the next save is made on that version) and keeps what the person typed in the fields. */
  const reloadVisit = async () => {
    setBusy(true);
    try {
      const fresh = await encountersApi.get(encounter.id);
      setEncounter(fresh);
      if (fresh.episode_can_edit === true) setWriteDeniedFor(null);
      setLatest(fresh);
      setStale('reloaded');
    } catch (err) {
      form.setFromError(err);
    } finally {
      setBusy(false);
    }
  };

  async function saveNotes(automatic = false) {
    if (!encounter || !canUpdate || !notesDirty || busy || caseBusy) return;
    setBusy(true);
    if (!automatic) form.reset();
    try {
      const updated = await encountersApi.update(encounter.id, { ...notes, ...version() });
      setEncounter((current) => current?.id === updated.id ? {
        ...current,
        ...notesOf(updated),
        updated_at: current.updated_at === encounter.updated_at ? updated.updated_at : current.updated_at,
      } : current);
      setStale(null);
      setNotesSaveFailed(false);
      if (!automatic) toast.show({ variant: 'success', message: t('encounter.notes_saved') });
    } catch (err) {
      setNotesSaveFailed(true);
      handleWriteDenial(err);
      if (isStaleWrite(err)) setStale('stale');
      else form.setFromError(err);
    } finally {
      setBusy(false);
    }
  }

  const saveFollowUp = async () => {
    if (!canUpdate || busy || caseBusy) return;
    setBusy(true);
    form.reset();
    try {
      const updated = await saveFollowUpRequest();
      setEncounter(updated);
      setFollowUpSaved(true);
    } catch (err) {
      handleWriteDenial(err);
      form.setFromError(err);
    } finally {
      setBusy(false);
    }
  };

  const complete = async (reason?: string) => {
    if (!episodeAllowsUpdate || busy || caseBusy) return;
    setBusy(true);
    form.reset();
    try {
      // MVP v1.5 §9 rule 10: unsaved notes are saved with *Complete visit* — if that fails, the visit stays open.
      await flushPending();
    } catch (err) {
      handleWriteDenial(err);
      form.setFromError(err);
      setBusy(false);
      setConfirmAction(null);
      return;
    }
    try {
      // #538: a visit with nothing recorded is closed with a reason - the server answers with a field error on `reason` first.
      const updated = reason ? await encountersApi.complete(encounter.id, reason) : await encountersApi.complete(encounter.id);
      setEncounter(updated);
      // 021 FR-030: *Next steps* until the user leaves this visit.
      markJustCompleted(updated.id);
      setCompletedId(updated.id);
      // Rule 27: no `invoice_id` means no draft (nothing to bill) — never a dead *Open invoice*.
      setCompletionInvoiceId(updated.invoice_id ?? null);
      setAnsweredBilling(updated.billing_state ?? null);
      if (updated.warnings?.length) toast.show({ variant: 'warning', message: t(`encounter.warning_${updated.warnings[0]}`) });
      else toast.show({ variant: 'success', message: t('encounter.completed') });
      setEmptyClose(false);
      setEmptyCloseReason('');
      setConfirmAction(null);
    } catch (err) {
      // #538: nothing recorded yet - keep the dialog open and ask for the reason, instead of a toast the user cannot act on.
      if (isApiError(err) && err.fieldErrors.reason) {
        setEmptyClose(true);
        setConfirmAction('complete');
        return;
      }
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
      setConfirmAction(null);
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (busy || caseBusy) return;
    setBusy(true);
    form.reset();
    try {
      const updated = await encountersApi.cancel(encounter.id, cancelReason);
      setEncounter(updated);
      toast.show({ variant: 'success', message: t('encounter.cancelled') });
      setCancelOpen(false);
      setCancelReason('');
    } catch (err) {
      form.setFromError(err);
    } finally {
      setBusy(false);
    }
  };

  const reopen = async () => {
    setBusy(true);
    try {
      const updated = await encountersApi.reopen(encounter.id, reopenReason.trim());
      setEncounter(updated);
      setReopenReason('');
      setCompletionInvoiceId(null);
      setAnsweredBilling(null);
      // 051: an open visit offers the earlier diagnoses — read them for the reopened visit.
      encountersApi
        .get(encounter.id)
        .then((fresh) => {
          setDiagnosisLinks({ required: !!fresh.services_need_diagnosis, earlier: fresh.earlier_diagnoses ?? [] });
          setRecordRequired(!!fresh.services_need_record);
        })
        .catch(() => undefined);
      toast.show({ variant: 'success', message: t('encounter.reopened') });
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setBusy(false);
      setConfirmAction(null);
    }
  };

  /** 021 US20 (MVP v1.16 §9 rule 24): set or clear *Treatment finished* — only the case fields change on the page. */
  const setCaseClosed = async (closed: boolean) => {
    if (busy || caseBusy) return;
    setCaseBusy(true);
    try {
      const updated = await encountersApi.setCase(encounter.id, closed, encounter.updated_at);
      setEncounter((e) => e?.id === updated.id ? {
        ...e,
        case_closed: updated.case_closed,
        case_closed_at: updated.case_closed_at,
        case_closed_by: updated.case_closed_by,
        // The write moved the visit on: the page holds the version the server wrote, or the next save is refused against the
        // person's own change and the notice says "someone else" when it was them.
        updated_at: updated.updated_at ?? e.updated_at,
      } : e);
      setStale(null);
      toast.show({ variant: 'success', message: t(closed ? 'visitCategory.case_closed' : 'visitCategory.case_reopened') });
    } catch (err) {
      // Audit CLN-04 / T127: someone else changed the visit since this page read it - the decision is refused, and the notice offers the
      // reload rather than a toast that leaves the person clicking the same stale version again.
      if (isStaleWrite(err)) { setStaleKind('visit'); setStale('stale'); }
      else toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setCaseBusy(false);
    }
  };

  const removeDiagnosis = async () => {
    if (!removeDiagnosisId) return;
    const isChronicCondition = encounter?.diagnoses.some((finding) => finding.id === removeDiagnosisId && finding.kind === 'chronic_condition') ?? false;
    try {
      await encountersApi.removeDiagnosis(removeDiagnosisId);
      setEncounter((e) => e && { ...e, diagnoses: e.diagnoses.filter((d) => d.id !== removeDiagnosisId) });
      setRemoveDiagnosisId(null);
      setRemoveDiagnosisFeedback({ variant: 'success', message: t(isChronicCondition ? 'encounter.findings.removed_from_visit' : 'common.delete') });
    } catch (err) {
      setRemoveDiagnosisId(null);
      setRemoveDiagnosisFeedback({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    }
  };

  /** 017 §9 rule 13: a chronic condition also reached the patient — reload the alerts only, keeping every draft. */
  const refreshAlerts = () => {
    encountersApi
      .get(encounter.id)
      .then((fresh) => setEncounter((e) => e?.id === fresh.id ? { ...e, patient: fresh.patient } : e))
      .catch(() => undefined);
    if (canReadPrescriptions) {
      prescriptionsApi.forVisit(encounter.id).then(setRx).catch(() => undefined);
    }
  };

  // MVP v1.5 §9 rule 10: the follow-up (and any pending notes) are saved before leaving for the booking.
  const bookFollowUp = async () => {
    if (busy || caseBusy) return;
    setBusy(true);
    form.reset();
    try {
      await flushPending();
    } catch (err) {
      handleWriteDenial(err);
      form.setFromError(err);
      setBusy(false);
      return;
    }
    bypassGuard.current = true;
    // 021 FR-029 (MVP v1.16 §9 rule 20): the follow-up notes become the booking's notes.
    navigate('/appointments', {
      state: { bookPatient: encounter.patient, date: followUp.follow_up_date || undefined, providerId: encounter.provider?.id, type: 'follow_up', notes: followUp.follow_up_notes },
    });
  };

  const openAppointment = (appointmentId: string) => {
    appointmentsApi
      .get(appointmentId)
      .then(setOpenedAppointment)
      .catch((err: unknown) => toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') }));
  };

  // 021 FR-030 (MVP v1.16 §9 rule 21): *Next steps* of a visit completed a moment ago.
  const showNextSteps = isCompleted && completedId === encounter.id;
  // 022 US2: *Open invoice* when the visit's invoice is known, *Create invoice* when it has none (Invoices Create).
  const invoiceTarget = completionInvoiceId ?? visitInvoice?.id ?? null;
  const canCreateInvoice = can('invoices', 'create') && canReadInvoices;
  // MVP v1.17 §12 rule 27 (R3): invoiced, no charge (with its reason) or not invoiced — the answer just received, else derived from
  // the visit's live invoice and its stored reason (unknown until the invoice lookup answers).
  const billingState =
    isCompleted && canReadInvoices
      ? (answeredBilling ?? visitBillingState(visitInvoice === undefined ? undefined : visitInvoice && { id: visitInvoice.id, status: visitInvoice.status }, encounter.no_charge_reason))
      : undefined;
  const noChargeReason = billingState?.state === 'no_charge' ? billingState.reason : null;
  const notInvoiced = billingState?.state === 'not_invoiced' && !invoiceTarget;
  const canWaive = notInvoiced && can('invoices', 'update');
  const openInvoice = () => {
    if (invoiceTarget) navigate(invoicePath(invoiceTarget));
  };
  const createInvoice = async () => {
    setInvoiceBusy(true);
    try {
      navigate(invoicePath((await invoicesApi.forEncounter(encounter.id)).id));
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setInvoiceBusy(false);
    }
  };
  const followUpOpen = followUp.follow_up_needed && !(upcoming && isFollowUpBooked(upcoming));

  const activeProcedures = encounter.procedures.filter((p) => p.status !== 'cancelled');
  // 053 (§9 rule 16, §28): the prescriptions not cancelled; the mark once one is issued (many visits need none — no warning).
  const livePrescriptions = (rx?.prescriptions ?? []).filter((p) => p.status !== 'cancelled');
  const issuedPrescriptions = (rx?.prescriptions ?? []).filter((p) => p.status === 'issued');
  const showPrescriptions = canReadPrescriptions && (prescriptionsEntitled || (rx?.prescriptions.length ?? 0) > 0);
  // RX2–RX3: writing needs Prescriptions Write (own visits for a doctor — the server says 404 otherwise) and the module.
  const canWritePrescriptions = can('prescriptions', 'write') && prescriptionsEntitled;
  const canPrintPrescriptions = can('prescriptions', 'print') && prescriptionsEntitled;
  const latestIssued = issuedPrescriptions[issuedPrescriptions.length - 1];
  const printLatestPrescription = () => {
    if (!latestIssued || !rx) return;
    void import('../components/prescriptions/print')
      .then(({ printPrescription }) => printPrescription(latestIssued, rx.letterhead))
      .catch((err: unknown) => toast.show({ variant: 'error', message: exportErrorMessage(err, t) }));
  };
  /** *Prescribe* on a diagnosis row (§9 rule 16): the *Prescription* section opens with that diagnosis linked. */
  const prescribe = (diagnosisId: string) => {
    setPrescribeFor({ diagnosisId, nonce: Date.now() });
    goToStep('prescription');
  };
  // 051 (MVP v1.49 §9 rule 26): does this visit have a diagnosis yet, and does the clinic require one on every new service?
  const hasDiagnosis = encounter.diagnoses.some((d) => d.kind === 'diagnosis');
  const needsDiagnosis = diagnosisLinks.required;
  // v1.63.10 (rule 31): what the visit still lacks before a service, as recorded so far; the server decides on the write.
  const missingRecord = recordRequired ? missingForServices(encounter) : [];
  const recordBlocked = isOpen && canUpdate && missingRecord.length > 0;

  // 052 (MVP v1.50 §12 rules 38–39, §9 rule 28): *Send insurance bill* / *Send cash bill* (one *Send bill* without a coverage in
  // force) hands the open visit's bill to the desk — the visit stays open; then the sent bill's state, *Open invoice* and, when
  // services were added since, *Send again* (the route of the bill already sent; a paid bill gets a supplementary one).
  const canSendBill = isOpen && can('invoices', 'send');
  // #47: the plan removed the grant, so the control is shown disabled with its reason instead of vanishing.
  const billWithheldByPlan = isOpen && withheldByPlan('invoices', 'send');
  const sentInvoices = (billingInfo?.invoices ?? []).filter((i) => i.source === 'visit');
  const sentDraft = sentInvoices.find((i) => i.status === 'draft');
  const shownSent = sentDraft ?? sentInvoices[sentInvoices.length - 1];
  const sendBill = async (billAs: invoicesApi.BillAs) => {
    setSendingBill(billAs);
    try {
      const sent = await invoicesApi.sendBill(encounter.id, billAs);
      const key = sent.cancelled ? 'encounter.bill.withdrawn' : sent.unchanged ? 'encounter.bill.unchanged' : sent.supplementary ? 'encounter.bill.sent_supplementary' : 'encounter.bill.sent';
      toast.show({ variant: sent.cancelled || sent.unchanged ? 'info' : 'success', message: t(key) });
      for (const warning of sent.warnings) toast.show({ variant: 'warning', message: t(warningKey(warning)) });
      setBillingVersion((v) => v + 1);
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setSendingBill(null);
    }
  };
  const sendButton = (billAs: invoicesApi.BillAs, labelKey: string, variant: 'primary' | 'secondary' = 'primary') => (
    <Button size="sm" variant={variant} isLoading={sendingBill === billAs} disabled={!!sendingBill} onClick={() => void sendBill(billAs)}>
      <Send className="h-4 w-4" aria-hidden="true" />
      {t(labelKey)}
    </Button>
  );
  const sendButtons = !canSendBill ? (billWithheldByPlan ? (
    <div className="flex flex-wrap items-center gap-ds-2" data-testid="bill-not-in-plan">
      <Button size="sm" variant="secondary" disabled title={t('encounter.bill.not_in_plan')}>
        <Send className="h-4 w-4" aria-hidden="true" />
        {t('encounter.bill.send')}
      </Button>
      <span className="text-xs text-text-secondary">{t('encounter.bill.not_in_plan')}</span>
    </div>
  ) : null) : sentInvoices.length === 0 ? (
    billingInfo?.can_bill_insurance ? (
      <>
        {sendButton('coverage', 'encounter.bill.send_insurance')}
        {sendButton('cash', 'encounter.bill.send_cash', 'secondary')}
      </>
    ) : (
      sendButton('coverage', 'encounter.bill.send')
    )
  ) : billingInfo?.bill_out_of_date && shownSent ? (
    <Button size="sm" isLoading={!!sendingBill} disabled={!!sendingBill} onClick={() => void sendBill(shownSent.bill_as)}>
      <RefreshCw className="h-4 w-4" aria-hidden="true" />
      {t('encounter.bill.send_again')}
    </Button>
  ) : null;

  // Reception notes N6 (2026-10-21): the services list says where the invoice comes from — an open visit's invoice is made when
  // the visit is completed (§12 rule 13) and reception collects it; a finished visit links its invoice (or creates it).
  const servicesBilling = isOpen ? (
    <div className="space-y-ds-2">
      <div className="flex flex-wrap items-center justify-between gap-ds-3">
        <p className="text-sm text-text-secondary">{t(canSendBill ? 'encounter.services.invoice_send_or_close' : 'encounter.services.invoice_on_complete')}</p>
        <div className="flex flex-wrap items-center gap-ds-2">
          {sendButtons}
          {isProvider && (
            <Button size="sm" variant={canSendBill ? 'secondary' : 'primary'} isLoading={busy} onClick={() => setConfirmAction('complete')}>
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              {t('encounter.actions.complete')}
            </Button>
          )}
        </div>
      </div>
      {sentInvoices.length > 0 && (
        <div className="flex flex-wrap items-center gap-ds-2" data-testid="sent-bill">
          {sentInvoices.map((i) => (
            <Badge key={i.id} variant={INVOICE_STATUS_VARIANT[i.status]}>
              {t(`encounter.bill.chip_${i.supplementary ? 'added_' : ''}${i.bill_as}`, { state: t(`invoice.status.${i.status}`) })}
            </Badge>
          ))}
          {canReadInvoices && shownSent && (
            <Button variant="secondary" size="sm" onClick={() => navigate(invoicePath(shownSent.id))}>
              <Receipt className="h-4 w-4" aria-hidden="true" />
              {t('encounter.actions.open_invoice')}
            </Button>
          )}
        </div>
      )}
      {billingInfo?.bill_out_of_date && <Alert variant="warning">{t('encounter.bill.out_of_date', { n: billingInfo.unbilled_count })}</Alert>}
    </div>
  ) : isCompleted && canReadInvoices ? (
    <div className="flex flex-wrap items-center gap-ds-2">
      {noChargeReason && <Badge variant="neutral">{noChargeLabel(noChargeReason, t)}</Badge>}
      {notInvoiced && <Badge variant="warning">{t('billing.no_charge.not_invoiced')}</Badge>}
      {invoiceTarget && (
        <Button variant="secondary" size="sm" onClick={openInvoice}>
          <Receipt className="h-4 w-4" aria-hidden="true" />
          {t('encounter.actions.open_invoice')}
        </Button>
      )}
      {canCreateInvoice && !invoiceTarget && visitInvoice === null && (
        <Button variant="secondary" size="sm" isLoading={invoiceBusy} onClick={() => void createInvoice()}>
          <Receipt className="h-4 w-4" aria-hidden="true" />
          {t('encounter.actions.create_invoice')}
        </Button>
      )}
    </div>
  ) : null;

  // 021 US13 (T123): the visit report — patient header + sections the viewer may read (FR-085). 062 FR-022: the source is built by `visitReportSourceOf` (reports/builders, shared with
  // the export harness) when the PDF is asked for; the page hands over its data and the lines that need its own helpers.
  const visitReportInput: VisitReportInput = {
    patient: encounter.patient,
    complaint: encounter.chief_complaint,
    intake: intake ? [{ label: t('reports.visit.intake'), value: intakeSummaryLine(intake, t) }] : [],
    diagnoses: encounter.diagnoses,
    procedures: activeProcedures.map((p) => {
      const teeth = procedureTeethOf(p, printLabelMode(labelMode));
      return { label: teeth ? `${p.name} (${teeth})` : p.name, total_price: `${p.total_price}` };
    }),
    plan: plans.map((p) => ({ label: p.title, value: t(`treatment_plan.status.${p.status}`) })),
    followUp: { needed: followUp.follow_up_needed, date: followUp.follow_up_date?.slice(0, 10) },
    prescriptions: issuedPrescriptions.flatMap((p) => p.items.map((item) => ({ label: `${p.number ?? ''} · ${drugLine(item, t)}`, value: doseLine(item, t) }))),
    // a date-only column arrives as UTC midnight: the calendar day is its first ten characters
    encounterDate: encounter.encounter_date.slice(0, 10),
    provider: encounter.provider,
  };
  const visitReportMenu = (
    <ReportMenu
      kind="visit"
      patientId={encounter.patient.id}
      subjectId={encounter.id}
      encounterId={encounter.id}
      fileName={`visit-${encounter.encounter_number}.pdf`}
      buildPdfBlob={async () => {
        // @react-pdf/renderer is a lazy chunk — never imported from a statically-reachable module.
        const [{ buildVisitReportBlob }, { visitReportSourceOf }] = await Promise.all([import('../reports/VisitReport'), import('../reports/builders')]);
        return buildVisitReportBlob({ source: visitReportSourceOf(visitReportInput, labelMode, currency, t, i18n.language), can, rtl: i18n.language === 'ar', t });
      }}
    />
  );

  const steps = visitSteps({ encounter, findings: encounter.diagnoses, teeth, plans, reviewed: chartReviewed, canSee: { chart: canChart, plan: canReadPlans } });
  // An open visit starts on Diagnosis (051), a finished one on its Summary (unless the address names a section).
  const activePanel: PanelId = panelChoice ?? (isOpen ? 'diagnosis' : 'summary');

  /**
   * Reception walk 2026-10-19: one section at a time, chosen from the button bar (kept in the address as `?panel=`).
   * 018 R2 kept: the opened section scrolls just under the sticky header and takes focus.
   */
  const goToStep = (step: PanelId) => {
    selectPanel(step);
    const section = document.getElementById(`step-${step}`);
    if (!section) return;
    section.scrollIntoView?.({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
    section.focus({ preventScroll: true });
  };

  // Every section stays mounted (drafts and loaded data survive a switch); only the open one is shown.
  const sectionProps = (step: PanelId) => ({
    id: `step-${step}`,
    tabIndex: -1,
    'aria-label': t(`encounter.panels.${step}`),
    'data-panel-open': activePanel === step ? 'true' : 'false',
    className: cn('scroll-mt-[var(--visit-header-h)] space-y-ds-5 focus:outline-none', activePanel !== step && 'hidden'),
  });

  const panelCounts: Partial<Record<PanelId, number>> = {
    history: historyCount,
    // 051 (§9 rule 16): the section's mark needs a diagnosis; its count is every finding.
    diagnosis: encounter.diagnoses.length,
    prescription: livePrescriptions.length,
    procedures: encounter.procedures.filter((p) => p.status !== 'cancelled').length,
    perio: linkedExams.length,
    documents: documents.length,
  };
  const stepDone = new Map<PanelId, boolean>([...steps.map((step) => [step.id as PanelId, step.done] as const), ['prescription', issuedPrescriptions.length > 0]]);
  // Final walk 2026-10-23: an assistant reads only her own visits, so the list was always empty for her — shown to
  // full readers and providers only.
  const showHistory = canFully('encounters', 'read') || isProvider;
  const panels: VisitPanel[] = PANEL_ORDER.filter((id) => {
    if (id === 'history') return showHistory;
    if (id === 'chart') return canChart;
    if (id === 'plan') return canReadPlans;
    if (id === 'perio') return canReadPerio;
    if (id === 'skin') return canSkin;
    if (id === 'prescription') return showPrescriptions;
    if (id === 'documents') return can('documents', 'read') || can('documents', 'upload');
    return true;
  }).map((id) => ({ id, label: t(`encounter.panels.${id}`), icon: PANEL_ICONS[id], done: stepDone.get(id), count: panelCounts[id] }));

  // 021 US20 (FR-124): the category fixed when the visit started, next to the patient's name in the strip.
  // Owner walk 2026-10-31 (D3): a session of a plan reads with its number beside the category.
  const sessionOf = consultation?.session;
  const displayedCategory = isProvider ? providerVisitCategory(encounter.visit_category) : encounter.visit_category;
  const categoryBadge = displayedCategory ? (
    <>
      <VisitCategoryBadge category={displayedCategory} providerView={isProvider} />
      {sessionOf && sessionOf.number !== null && (
        <span className="ms-ds-2 text-sm text-text-secondary">
          {sessionOf.of === null ? t('treatmentSessions.chip_plain', { number: sessionOf.number }) : t('treatmentSessions.chip', { number: sessionOf.number, total: sessionOf.of })} · {sessionOf.plan_number}
        </span>
      )}
    </>
  ) : undefined;

  const canTreat = isOpen && canUpdate && can('dental_chart', 'write');
  const documentsCard =
    can('documents', 'read') || can('documents', 'upload') ? (
      <EncounterDocumentsCard
        patientId={encounter.patient.id}
        encounterId={encounter.id}
        encounterStatus={encounter.status}
        attachFiles={attachFiles}
        onAttachHandled={() => setAttachFiles(null)}
        onLoaded={setDocuments}
      />
    ) : null;
  // 021 FR-027: the periodontal card — exams of this visit and the patient's last completed exam.
  const perioCard = canReadPerio ? (
    <EncounterPerioCard
      encounter={encounter}
      onNew={isOpen && canPerio ? () => void startPerioExam() : undefined}
      starting={startingPerio}
      onLinkedChange={setLinkedExams}
    />
  ) : null;

  return (
    <DocumentsRefreshProvider>
    <div>
      <VisitHeader patientName={patientName} hasClinicalAlerts={hasClinicalAlerts}>
      <PageHeader
        className="mb-ds-2"
        title={t('encounter.title', { number: encounter.encounter_number })}
        icon={<Stethoscope />}
        actions={
          <div className="flex flex-wrap items-center gap-ds-2">
            <Badge variant={STATUS_VARIANT[encounter.status]} size="lg">{t(`encounters.statuses.${encounter.status}`)}</Badge>
            <EmergencyTakeoverAction encounterId={encounter.id} status={encounter.status} onTakenOver={async () => {
              const fresh = await encountersApi.get(encounter.id);
              setEncounter(fresh);
              setLatest(fresh);
              setNotes(notesOf(fresh));
              setFollowUp(followUpOf(fresh));
            }} />
            <EditedMark at={encounter.reopened_at} by={encounter.reopened_by_user ? providerName(encounter.reopened_by_user, i18n.language) : null} reason={encounter.reopen_reason} />
            {/* #538: the visit was closed with nothing recorded - the marker carries the reason in its title. */}
            <ClosedEmptyMark at={encounter.closed_empty_at} reason={encounter.closed_empty_reason} />
            {/* 013 B009-6: only providers complete visits (§9 rule 8). */}
            {isOpen && isProvider && episodeAllowsUpdate && (
              <Button size="sm" isLoading={busy} onClick={() => setConfirmAction('complete')}>
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                {t('encounter.actions.complete')}
              </Button>
            )}
            {/* MVP v1.17 §12 rule 27: why the visit has no invoice — a neutral chip with its reason, or a warning when it was not invoiced. */}
            {noChargeReason && <Badge variant="neutral" size="lg">{noChargeLabel(noChargeReason, t)}</Badge>}
            {notInvoiced && <Badge variant="warning" size="lg">{t('billing.no_charge.not_invoiced')}</Badge>}
            {isCompleted && canReadInvoices && invoiceTarget && (
              <Button variant="secondary" size="sm" onClick={openInvoice}>
                <Receipt className="h-4 w-4" aria-hidden="true" />
                {t('encounter.actions.open_invoice')}
              </Button>
            )}
            {/* Kept on a no-charge visit too: charging anyway creates the draft (rule 27, R6). */}
            {isCompleted && canCreateInvoice && !invoiceTarget && visitInvoice === null && (
              <Button variant="secondary" size="sm" isLoading={invoiceBusy} onClick={() => void createInvoice()}>
                <Receipt className="h-4 w-4" aria-hidden="true" />
                {t('encounter.actions.create_invoice')}
              </Button>
            )}
            {canWaive && (
              <Button variant="secondary" size="sm" onClick={() => setNoChargeOpen(true)}>
                <Ban className="h-4 w-4" aria-hidden="true" />
                {t('billing.no_charge.mark')}
              </Button>
            )}
            {can('documents', 'upload') && encounter.status !== 'cancelled' && (
              <FileTrigger
                name="visit-attach-document"
                size="sm"
                accept={ACCEPT}
                multiple
                onFiles={(files) => {
                  // 044 (found by the e2e run): the upload dialog lives in the Documents section — open it, or the dialog
                  // would stay inside a hidden section and nothing would appear.
                  setAttachFiles(files);
                  selectPanel('documents');
                }}
              >
                <Paperclip className="h-4 w-4" aria-hidden="true" />
                {t('encounter.attach_document')}
              </FileTrigger>
            )}
            {canReadVisitDocuments && (
              <DocumentsMenu
                onChoose={(kind) => setDocumentDialog(kind)}
                restAvailable={restAvailableFor === encounter.id}
              />
            )}
            {/* v1.63.14 (MVP §29 VD12): review notice, medical report, detailed report - one button, one menu. */}
            <Button variant="secondary" size="sm" onClick={() => navigate(back.to)}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              {backLabel}
            </Button>
          </div>
        }
      />
      {/* Reception walk 2026-10-19: the patient and the visit side by side, then one button per section (the earlier visits are a section since 2026-10-23). */}
      {/* Reception notes N5 (2026-10-21): both cards compact — a small heading, each label and value on one line, the
          visit's actions in a row — so the section buttons come up without scrolling. */}
      {/* 064 (MVP v1.63.10 §9 rule 16): the patient card (photo or gender figure, identity once) and the visit card (date, provider,
          appointment, category, the recorded financial file type with its policy details) live in VisitContextCards; the visit's
          actions below are passed in as they were. */}
      <VisitContextCards
        encounter={encounter}
        category={categoryBadge}
        dateText={dateFmt(encounter.encounter_date)}
        onOpenAppointment={canReadAppointments ? openAppointment : undefined}
      >
          {canUpdate && (
            <div className="ms-auto flex flex-wrap items-center gap-ds-3" data-testid="visit-actions">
              {isOpen && (
                <Button size="sm" variant="danger" onClick={() => setCancelOpen(true)}>
                  <XCircle className="h-4 w-4" aria-hidden="true" />
                  {t('encounter.actions.cancel')}
                </Button>
              )}
              {/* 059 (§9 rule 25): Owner/Admin reopen any visit; a doctor with Encounters Update reopens their own. */}
              {encounter.status === 'completed' && (canFully('encounters', 'update') || (can('encounters', 'update') && encounter.provider?.id === user?.id)) && (
                <Button size="sm" variant="secondary" isLoading={busy} onClick={() => setConfirmAction('reopen')}>
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  {t('encounter.actions.reopen')}
                </Button>
              )}
              {/* 021 US20 (FR-125, MVP v1.16 §9 rule 24): providers close the case on an in-progress or completed visit. */}
              {isProvider && encounter.status !== 'cancelled' && (
                <div className="min-w-0" title={t('visitCategory.treatment_finished_hint')}>
                  <Toggle
                    name="case_closed"
                    label={t('visitCategory.treatment_finished')}
                    checked={!!encounter.case_closed}
                    disabled={caseBusy || busy}
                    onChange={(closed) => void setCaseClosed(closed)}
                  />
                  {/* Owner's request 2026-11-23: the explanation as a hover tip, not a second line (screen readers still read it). */}
                  <p className="sr-only">{t('visitCategory.treatment_finished_hint')}</p>
                </div>
              )}
            </div>
          )}
      </VisitContextCards>
      {/* Owner 2026-12-31: the visit's responsibility block is gone. Registering a visit is not the reception desk's job:
          any member holding Encounters Create may do it, and the visit records who did (`created_by`, in the audit trail).
          The block asked for a "missing responsible receptionist" the product does not need, so it is not replaced by
          another prompt — see the rule at the permission check in `server/src/modules/encounter/encounter.routes.ts`. */}
      {/* Clinical alerts, courses and read-only notice stay together in the visit details. */}
      <PatientStrip
        className="mt-ds-1 border-t border-border"
        patient={encounter.patient}
        hubTab="visits"
        contextOnly
        notice={!isOpen ? t('encounter.read_only_notice', { status: t(`encounters.statuses.${encounter.status}`) }) : undefined}
        onCourse={rx?.on_course}
      />
      </VisitHeader>

      {encounter.appointment?.unpaid_admission_reason && (
        <Alert variant="warning" className="mb-ds-4">
          {t('billing.admission_exception', { reason: encounter.appointment.unpaid_admission_reason })}
        </Alert>
      )}

      {showNextSteps && (
        <NextStepsPanel
          onBookFollowUp={followUpOpen && canBookFollowUp ? () => void bookFollowUp() : undefined}
          onBackToToday={canReadAppointments ? () => navigate('/today') : undefined}
          onOpenInvoice={canReadInvoices && invoiceTarget ? openInvoice : undefined}
          onCreateInvoice={canCreateInvoice && notInvoiced ? () => void createInvoice() : undefined}
          noCharge={!!noChargeReason}
          onPrintPrescription={canPrintPrescriptions && latestIssued ? printLatestPrescription : undefined}
          onSendPrescription={
            canPrintPrescriptions && can('messages', 'send') && latestIssued ? () => setSendingRx({ id: latestIssued.id, number: latestIssued.number }) : undefined
          }
          reportMenu={visitReportMenu}
          onDismiss={() => setCompletedId(null)}
          busy={busy}
          invoiceBusy={invoiceBusy}
        />
      )}
      {sendingRx && (
        <Suspense fallback={null}>
          <PrescriptionSendDialog open prescription={sendingRx} onClose={() => setSendingRx(null)} />
        </Suspense>
      )}
      <VisitDocumentDialogs
        target={documentDialog ? { kind: documentDialog, encounterId: encounter.id, patientId: encounter.patient.id, providerId: encounter.provider?.id } : null}
        onClose={() => setDocumentDialog(null)}
        onChanged={() => setVisitDocumentsVersion((v) => v + 1)}
        onBookFollowUp={canBookFollowUp ? bookFollowUp : undefined}
      />


      {canReadInvoices && patientId && outstandingPatient === patientId && (
        <Alert variant="warning" className="mb-ds-3">{t('billing.patient_unpaid_invoices')}</Alert>
      )}
      {(notesDirty || followUpDirty) && !stale && (!canUpdate || (notesDirty && notesSaveFailed)) && (
        <Alert variant="warning" className="mb-ds-3">{t('encounter.notes_unsaved_authority_warning')}</Alert>
      )}
      {form.banner && <Alert variant="error" className="mb-ds-5">{form.banner}</Alert>}
      {stale && (
        <StaleVisitNotice
          state={stale}
          kind={staleKind}
          latest={latest}
          draft={notes}
          busy={busy}
          onReload={() => void reloadVisit()}
          onDismiss={() => setStale(null)}
        />
      )}

      <VisitPanelBar className="my-ds-5" panels={panels} active={activePanel} onSelect={(panel) => goToStep(panel as PanelId)} />

      <div className="space-y-ds-5">
          {showHistory && (
            <section {...sectionProps('history')}>
              <PatientVisitHistory
                active={activePanel === 'history'}
                patientId={encounter.patient.id}
                currentId={encounter.id}
                statementAction={activePanel === 'history' && (
                  <div className="space-y-ds-3">
                    <VisitStatementOverview
                      key={encounter.patient.id}
                      patient={encounter.patient}
                      encounterId={encounter.id}
                      cancelled={encounter.status === 'cancelled'}
                    />
                  </div>
                )}
                live={{
                  chief_complaint: encounter.chief_complaint,
                  status: encounter.status,
                  diagnoses: encounter.diagnoses.length,
                  procedures: encounter.procedures.filter((p) => p.status !== 'cancelled').length,
                }}
                patientDateOfBirth={encounter.patient.date_of_birth}
                restAvailable={canReadVisitDocuments && restAvailableFor === encounter.id}
                onCount={setHistoryCount}
              />
            </section>
          )}

          {/* 075 (MVP §9): start with the complaint and findings; group patient alerts and vital signs above the notes. */}
          <section {...sectionProps('diagnosis')}>
            <div data-layout="diagnosis-grid" className="grid grid-cols-1 gap-ds-3 lg:grid-cols-3">
              <div className="min-w-0">
                <Card title={t('encounter.chief_complaint')} compact>
                  <SuggestedTextarea suggestions="chief_complaint" name="chief_complaint" aria-label={t('encounter.chief_complaint')} value={notes.chief_complaint} disabled={!isOpen || !canUpdate} onValueChange={(chief_complaint) => setNotes({ ...notes, chief_complaint })} rows={2} />
                </Card>
              </div>

              {/* 017: symptoms and signs — catalogue search, teeth. */}
              <div className="min-w-0">
              <EncounterFindingsCard
                encounter={encounter}
                kinds={SIGN_KINDS}
                title={t('encounter.findings.signs_symptoms')}
                searchLabel={t('encounter.findings.search_signs_symptoms')}
                onChange={(update) => setEncounter((e) => e && { ...e, diagnoses: update(e.diagnoses) })}
                onRemove={(finding) => setRemoveDiagnosisId(finding.id)}
                onChronicSaved={refreshAlerts}
                onChartChanged={() => setChartVersion((v) => v + 1)}
                chartKey={teeth}
              />
              </div>

              {/* 017: diagnoses with role, certainty, tooth selection and chart suggestions. */}
              <div className="min-w-0">
              <EncounterFindingsCard
                encounter={encounter}
                kinds={DIAGNOSIS_KINDS}
                title={t('encounter.findings.diagnosis_title')}
                searchLabel={t('encounter.findings.search_diagnoses')}
                onChange={(update) => setEncounter((e) => e && { ...e, diagnoses: update(e.diagnoses) })}
                onRemove={(finding) => setRemoveDiagnosisId(finding.id)}
                onChronicSaved={refreshAlerts}
                onChartChanged={() => setChartVersion((v) => v + 1)}
                chartKey={teeth}
                onPrescribe={showPrescriptions && canWritePrescriptions && (rx?.window_open ?? isOpen) ? (finding) => prescribe(finding.id) : undefined}
              />
              </div>
            </div>

            <div data-layout="clinical-context" className="grid grid-cols-1 items-start gap-ds-4 lg:grid-cols-3">
              <div className="min-w-0">
                <EncounterIntakeCard encounter={encounter} intake={intake} onChange={setIntake} compact title={t('encounter.vital_signs')} />
              </div>
              <div className="min-w-0">
                <EncounterFindingsCard
                  encounter={encounter}
                  kinds={CHRONIC_KINDS}
                  title={t('encounter.alert_chronic')}
                  searchLabel={t('encounter.search_chronic')}
                  recordedSummary={encounter.patient.alerts.chronic_conditions}
                  onManagePatientHistory={can('patients', 'update') ? () => {
                    const query = new URLSearchParams({ returnTo: `${location.pathname}${location.search}` });
                    navigate(`/patients/${encounter.patient.id}/edit?${query.toString()}`);
                  } : undefined}
                  onChange={(update) => setEncounter((e) => e && { ...e, diagnoses: update(e.diagnoses) })}
                  onRemove={(finding) => setRemoveDiagnosisId(finding.id)}
                  onChronicSaved={refreshAlerts}
                />
              </div>
              <div className="min-w-0">
                <VisitAllergiesCard
                  key={encounter.patient.id}
                  patientId={encounter.patient.id}
                  summary={encounter.patient.alerts.allergies}
                  editable={isOpen && can('patients', 'read') && can('patients', 'update')}
                  onSaved={refreshAlerts}
                />
              </div>
            </div>

            {/* The clinical and examination notes, side by side when space permits, with the one *Save notes* (it saves the
                complaint above too). */}
            <Card title={t('encounter.notes_title')} data-layout="notes-row">
              <div className="space-y-ds-3">
                <div data-layout="notes-fields" className="grid grid-cols-1 gap-ds-3 lg:grid-cols-2">
                  <div className="min-w-0">
                    <SuggestedTextarea suggestions="clinical_notes" name="clinical_notes" label={t('encounter.visit_details')} value={notes.clinical_notes} disabled={!isOpen || !canUpdate} onValueChange={(clinical_notes) => setNotes({ ...notes, clinical_notes })} rows={2} />
                  </div>
                  <div className="min-w-0">
                    <SuggestedTextarea suggestions="examination_notes" name="examination_notes" label={t('encounter.notes_title')} value={notes.examination_notes} disabled={!isOpen || !canUpdate} onValueChange={(examination_notes) => setNotes({ ...notes, examination_notes })} rows={2} />
                  </div>
                </div>
                {isOpen && canUpdate && (
                  <Button size="sm" isLoading={busy} disabled={caseBusy || !notesDirty} onClick={() => void saveNotes()}>{t('encounter.save_notes')}</Button>
                )}
              </div>
            </Card>
          </section>

          {/* 053 (MVP v1.51 §9 rule 16, §28): the visit's prescriptions — drafted, issued and printed here (3 clicks, SC-001). */}
          {showPrescriptions && (
            <section {...sectionProps('prescription')}>
              {activePanel === 'prescription' &&
                (rx ? (
                  <Suspense fallback={<Skeleton variant="block" />}>
                    <PrescriptionPanel
                      encounterId={encounter.id}
                      findings={encounter.diagnoses}
                      data={rx}
                      onChange={setRx}
                      prescribeFor={prescribeFor}
                      onPrescribeHandled={() => setPrescribeFor(null)}
                      canWrite={canWritePrescriptions}
                      canPrint={canPrintPrescriptions}
                      onRecordWeight={canRecordInVisit(can, encounter) ? () => goToStep('diagnosis') : undefined}
                    />
                  </Suspense>
                ) : (
                  <Skeleton variant="block" />
                ))}
            </section>
          )}

          {canChart ? (
            <section {...sectionProps('chart')}>
              <DentalChartSection
                patientId={encounter.patient.id}
                encounterId={isOpen ? encounter.id : undefined}
                patientDateOfBirth={encounter.patient.date_of_birth}
                allowPlan={isOpen && can('treatment_plans', 'write')}
                refreshKey={chartVersion}
                onTeethChange={setTeeth}
                onPlanChange={() => setPlansVersion((v) => v + 1)}
                onTreat={
                  canTreat && !recordBlocked
                    ? (initial) => {
                        setTreatTooth(initial);
                        setProcedureDialog({ open: true, item: null });
                      }
                    : undefined
                }
              />
              {isOpen && canUpdate && (
                <div className="flex flex-wrap items-center gap-ds-3">
                  {chartReviewed ? (
                    <>
                      <Badge variant="success" size="lg">
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        {t('encounter.steps.reviewed')}
                      </Badge>
                      <Button variant="ghost" size="sm" onClick={() => setChartReviewed(false)}>{t('encounter.steps.undo_reviewed')}</Button>
                    </>
                  ) : (
                    <Button variant="secondary" size="sm" onClick={() => setChartReviewed(true)}>{t('encounter.steps.mark_reviewed')}</Button>
                  )}
                </div>
              )}
            </section>
          ) : null}

          {canSkin && (
            <section {...sectionProps('skin')}>
              {activePanel === 'skin' && (
                <Suspense fallback={<Skeleton variant="block" />}>
                  <SkinWorkspace patient={encounter.patient} encounterId={isOpen ? encounter.id : null} />
                </Suspense>
              )}
            </section>
          )}
          {perioCard && <section {...sectionProps('perio')}>{perioCard}</section>}
          {documentsCard && <section {...sectionProps('documents')}>{documentsCard}</section>}

          <section {...sectionProps('procedures')}>
            {/* 051 (MVP v1.49 §9 rule 26): a reminder while the visit has no diagnosis — a warning when the clinic requires one on
                every service, a note otherwise — with the way to the *Diagnosis* section. */}
            {isOpen && canUpdate && !hasDiagnosis && (
              <div data-testid="services-diagnosis-reminder">
                <Alert variant={needsDiagnosis ? 'warning' : 'info'}>
                  <span className="flex flex-wrap items-center gap-ds-2">
                    <span>{t(needsDiagnosis ? 'encounter.services.diagnosis_reminder_required' : 'encounter.services.diagnosis_reminder')}</span>
                    <Button size="sm" variant="secondary" onClick={() => goToStep('diagnosis')}>
                      <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                      {t('encounter.services.open_diagnosis')}
                    </Button>
                  </span>
                </Alert>
              </div>
            )}
            {/* v1.63.10 (MVP §9 rule 31): the clinic requires the consultation record first - what is missing, and the way to Diagnosis. */}
            {recordBlocked && (
              <div data-testid="services-record-reminder">
                <Alert variant="warning">
                  <span className="flex flex-wrap items-center gap-ds-2">
                    <span>{t('encounter.services.record_required', { parts: missingRecord.map((part) => t(`encounter.services.record_part_${part}`)).join(t('encounter.services.record_join')) })}</span>
                    <Button size="sm" variant="secondary" onClick={() => goToStep('diagnosis')}>
                      <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                      {t('encounter.services.open_diagnosis')}
                    </Button>
                  </span>
                </Alert>
              </div>
            )}
            {/* Reception notes N6/N7: select, select all, cancel the selected services; where the invoice comes from. */}
            <VisitServicesCard
              procedures={encounter.procedures}
              plans={plans}
              showPlanBadges={canReadPlans}
              editable={isOpen && canUpdate}
              onAdd={() => setProcedureDialog({ open: true, item: null })}
              addDisabled={recordBlocked}
              onEdit={(p) => setProcedureDialog({ open: true, item: p })}
              onExecutionChanged={encounter.status !== 'cancelled' && canUpdate && user?.id === encounter.provider?.id ? (saved) => {
                setEncounter((e) => e?.id === saved.encounter_id ? { ...e, procedures: upsertById(e.procedures, saved) } : e);
                // The row comes from `encounter.procedures`; the bill header comes from `billingInfo`, which is keyed on
                // `billingVersion` (the query above). Without this bump the table shows the new service and the header
                // still answers from the pre-add payload, where `bill_out_of_date` is false because `unbilled` is 0 -
                // so a doctor who has just added a service is offered no way to send the bill at all (issue #45).
                // `onRemoved` and the session control already bump it; adding a service changes exactly the same answer.
                setBillingVersion((v) => v + 1);
              } : undefined}
              onCancelled={(saved) => {
                setEncounter((e) => e && { ...e, procedures: saved.reduce((rows, row) => upsertById(rows, row), e.procedures) });
                setPlansVersion((v) => v + 1);
                setChartVersion((v) => v + 1);
              }}
              onRemoved={(removed) => {
                setEncounter((e) => e?.id === removed.encounter_id ? { ...e, procedures: e.procedures.filter((row) => row.id !== removed.id) } : e);
                setPlansVersion((v) => v + 1);
                setChartVersion((v) => v + 1);
                setBillingVersion((v) => v + 1);
              }}
              billing={activePanel === 'procedures' ? servicesBilling : undefined}
              consultation={encounter.status === 'cancelled' ? null : consultation}
              completed={isCompleted}
              onOpenInvoice={(invoiceId) => navigate(invoicePath(invoiceId))}
              collection={encounter.status === 'cancelled' ? null : billingInfo}
              onReturnRequested={() => setBillingVersion((v) => v + 1)}
            />
            <VisitStatementButton patient={encounter.patient} encounterId={encounter.id} cancelled={encounter.status === 'cancelled'} />
          </section>

          {canReadPlans && (
            <section {...sectionProps('plan')}>
              {/* 056 (MVP v1.56 §9): *Session 2 of 3 — TP-…*, or one click to make this visit a session of an open plan. */}
              <VisitSessionControl
                encounterId={encounter.id}
                patientId={encounter.patient.id}
                planId={encounter.treatment_plan_id}
                canChange={isOpen && canUpdate}
                plans={plans}
                expectedUpdatedAt={encounter.updated_at}
                onStale={() => { setStaleKind('visit'); setStale('stale'); }}
                onChanged={(updated) => {
                  setEncounter(updated);
                  setBillingVersion((v) => v + 1); // D9: the services card reads the new classification at once
                }}
                pending={encounter.visit_category === 'pending_classification'}
              />
              <EncounterPlansCard
                plans={plans}
                patientId={encounter.patient.id}
                canRecord={isOpen && canUpdate && can('treatment_plans', 'write') && !recordBlocked}
                onRecord={(planned) => setProcedureDialog({ open: true, item: null, planned })}
                version={plansVersion}
              />
              {isOpen && can('treatment_plans', 'write') && (
                <Button variant="secondary" onClick={() => setPlanDialogOpen(true)}>
                  <ClipboardList className="h-4 w-4" aria-hidden="true" />
                  {t('encounter.plans.new_from_visit')}
                </Button>
              )}
            </section>
          )}

          <section {...sectionProps('summary')}>
            <VisitSummaryCard
              encounter={encounter}
              findings={encounter.diagnoses}
              teeth={teeth}
              plans={plans}
              documents={documents}
              perioExams={canReadPerio ? linkedExams : undefined}
              prescriptions={showPrescriptions ? (rx?.prescriptions ?? []) : undefined}
              visitDocuments={canReadVisitDocuments ? (visitDocuments?.filter((d) => d.status === 'issued' && d.kind === 'medical_report') ?? null) : undefined}
              onOpenVisitDocuments={() => setDocumentDialog('medical_report')}
              intake={intake}
              notesDirty={notesDirty}
              followUp={followUp}
              upcomingAppointments={upcoming}
              followUpCard={
                <FollowUpCard
                  value={followUp}
                  onChange={setFollowUp}
                  disabled={!followUpEditable}
                  onSave={saveFollowUp}
                  onBook={bookFollowUp}
                  canBook={canBookFollowUp}
                  saving={busy}
                  dateError={form.fieldErrors.follow_up_date}
                  savedNote={followUpSaved && !followUpDirty ? t('encounter.follow_up_saved') : null}
                />
              }
              canComplete={isOpen && isProvider && episodeAllowsUpdate}
              busy={busy || caseBusy}
              onComplete={() => setConfirmAction('complete')}
              onBookFollowUp={isOpen && canBookFollowUp ? bookFollowUp : undefined}
              onGoTo={goToStep}
            />
          </section>
      </div>

      {canWaive && (
        <NoChargeDialog
          open={noChargeOpen}
          visit={{ id: encounter.id, encounter_number: encounter.encounter_number, patient: patientName }}
          onClose={() => setNoChargeOpen(false)}
          onSaved={(result) => {
            setNoChargeOpen(false);
            if ('status' in result) {
              toast.show({ variant: 'success', message: t('billing.no_charge.requested') });
              return;
            }
            setEncounter(
              (e) => e && { ...e, no_charge_reason: result.no_charge_reason, no_charge_note: result.no_charge_note, no_charge_by: result.no_charge_by, no_charge_at: result.no_charge_at }
            );
            setAnsweredBilling(result.billing_state);
            toast.show({ variant: 'success', message: t('billing.no_charge.saved') });
          }}
        />
      )}

      <ProcedureDialog
        open={procedureDialog.open}
        encounterId={encounter.id}
        patientId={encounter.patient.id}
        patientDateOfBirth={encounter.patient.date_of_birth}
        procedure={procedureDialog.item}
        initialPlannedItem={procedureDialog.planned}
        initialTooth={procedureDialog.item ? null : treatTooth}
        diagnoses={encounter.diagnoses}
        earlierDiagnoses={diagnosisLinks.earlier}
        diagnosisRequired={needsDiagnosis}
        onDiagnosisAdded={(diagnosis) => setEncounter((e) => e && { ...e, diagnoses: upsertById(e.diagnoses, diagnosis) })}
        onOpenDiagnosis={() => {
          setProcedureDialog({ open: false, item: null });
          setTreatTooth(null);
          goToStep('diagnosis');
        }}
        onClose={() => {
          setProcedureDialog({ open: false, item: null });
          setTreatTooth(null);
        }}
        onSaved={(saved, options) => {
          // 014 S009-4: *Save and add another* keeps the dialog open (without the planned item it started from); a
          // tooth saved on the way through several (owner 2026-10-23) leaves it as it is.
          if (!options?.partial) {
            setProcedureDialog(options?.again ? { open: true, item: null } : { open: false, item: null });
            setTreatTooth(null);
          }
          setEncounter((e) => e && { ...e, procedures: upsertById(e.procedures, saved) });
          setPlansVersion((v) => v + 1);
          setChartVersion((v) => v + 1);
          if (saved.status === 'cancelled') toast.show({ variant: 'success', message: t('encounter.procedure.cancelled_toast') });
        }}
      />

      <UnsavedChangesPrompt
        when={notesDirty || followUpDirty}
        bypassRef={bypassGuard}
        title={t('encounter.unsaved.title')}
        message={t('encounter.unsaved.message')}
      />

      <Modal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title={t('encounter.actions.cancel')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelOpen(false)}>{t('common.cancel')}</Button>
            <Button variant="danger" isLoading={busy} onClick={cancel}>{t('encounter.actions.cancel')}</Button>
          </>
        }
      >
        <SuggestedTextarea suggestions="cancellation_reason" name="reason" required label={t('encounter.cancel_reason')} value={cancelReason} error={form.fieldErrors.reason} onValueChange={setCancelReason} rows={2} />
      </Modal>

      <Modal
        open={confirmAction !== null}
        onClose={() => { setConfirmAction(null); setEmptyClose(false); }}
        title={t('common.confirm')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => { setConfirmAction(null); setEmptyClose(false); }}>{t('common.cancel')}</Button>
            <Button
              isLoading={busy}
              disabled={
                (confirmAction === 'reopen' && (reopenReason.trim().length < 3 || reopenReason.trim().length > 300)) ||
                (confirmAction === 'complete' && emptyClose && (emptyCloseReason.trim().length < 3 || emptyCloseReason.trim().length > 300))
              }
              onClick={() => (confirmAction === 'complete' ? void complete(emptyClose ? emptyCloseReason.trim() : undefined) : void reopen())}
            >
              {t('common.confirm')}
            </Button>
          </>
        }
      >
        <p className="text-md text-text">
          {confirmAction === 'complete'
            ? (emptyClose ? t('encounter.close_empty_confirm') : t('encounter.complete_confirm'))
            : t('encounter.reopen_confirm')}
        </p>
        {confirmAction === 'complete' && emptyClose && (
          <SuggestedTextarea
            suggestions="cancellation_reason"
            name="reason"
            required
            label={t('encounter.close_empty_reason')}
            hint={t('encounter.close_empty_reason_hint')}
            maxLength={300}
            value={emptyCloseReason}
            onValueChange={setEmptyCloseReason}
            rows={2}
          />
        )}
        {confirmAction === 'reopen' && (
          <SuggestedTextarea
            suggestions="cancellation_reason"
            name="reopen_reason"
            required
            label={t('encounter.reopen_reason')}
            hint={t('encounter.reopen_reason_hint')}
            maxLength={300}
            value={reopenReason}
            onValueChange={setReopenReason}
            rows={2}
          />
        )}
      </Modal>

      <AppointmentDialog appointment={openedAppointment} onClose={() => setOpenedAppointment(null)} onChanged={setOpenedAppointment} />

      <PlanFormDialog
        open={planDialogOpen}
        patientId={encounter.patient.id}
        encounterId={encounter.id}
        onClose={() => setPlanDialogOpen(false)}
        onSaved={() => setPlanDialogOpen(false)}
      />

      <Modal
        open={removeDiagnosisId !== null || removeDiagnosisFeedback !== null}
        onClose={() => { setRemoveDiagnosisId(null); setRemoveDiagnosisFeedback(null); }}
        title={removeDiagnosisFeedback ? t('common.status') : t('common.confirm')}
        size="sm"
        footer={
          removeDiagnosisFeedback ? (
            <Button onClick={() => setRemoveDiagnosisFeedback(null)}>{t('common.done')}</Button>
          ) : (
            <>
            <Button variant="secondary" onClick={() => setRemoveDiagnosisId(null)}>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={removeDiagnosis}>{t('common.delete')}</Button>
            </>
          )
        }
      >
        {removeDiagnosisFeedback
          ? <Alert variant={removeDiagnosisFeedback.variant}>{removeDiagnosisFeedback.message}</Alert>
          : <p className="text-md text-text">
            {encounter?.diagnoses.some((finding) => finding.id === removeDiagnosisId && finding.kind === 'chronic_condition')
              ? t('encounter.findings.remove_visit_only')
              : t('common.confirm')}
          </p>}
      </Modal>
    </div>
    </DocumentsRefreshProvider>
  );
}
