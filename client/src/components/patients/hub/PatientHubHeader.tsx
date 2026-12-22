import { useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle, Baby, CalendarClock, ChevronDown, ChevronUp, MoreHorizontal, Pill, ScanFace, ShieldAlert, ShieldCheck, Stethoscope, StickyNote, UserX, Wallet,
} from 'lucide-react';
import type * as patientsApi from '../../../api/patients';
import { useFormatTime } from '../../../utils/time';
import { ageParts, localToday, dateLocale } from '../../../utils/date';
import { useMediaQuery } from '../../../hooks/useMediaQuery';
import { Alert, Badge, Button, Chip, FileTrigger, Popover, cn } from '../../ui';
import { ImageAvatar } from '../../ImageAvatar';
import { SecondName } from '../../SecondName';
import { personNames } from '../../../utils/names';
import { countryName } from '../../../utils/countries';
import { STATUS_TONE, expiryNote, fileTypeLabel } from '../coverage';
import { BalanceChip } from '../../billing/BalanceChip';
import { useAuth } from '../../../context/AuthContext';
import { usePermissions } from '../../../hooks/usePermissions';
import { IncompleteBadge } from '../IncompleteBadge';
import { OnCourseChip } from '../../prescriptions/OnCourseChip';

/** One quick action of the header (FR-009) — a button, or a file picker for *Upload document*. */
export interface HubAction {
  id: string;
  label: string;
  icon: ReactNode;
  variant?: 'primary' | 'secondary';
  busy?: boolean;
  onClick?: () => void;
  files?: { name: string; accept: string; onFiles: (files: File[]) => void };
}

/** The provider's appointment of today that waits for its visit (013 B009-7). */
export interface TodaysVisit {
  text: string;
  label: string;
  busy: boolean;
  onStart: () => void;
}

export interface PatientHubHeaderProps {
  summary: patientsApi.PatientSummary;
  actions: HubAction[];
  todays?: TodaysVisit | null;
  error?: string | null;
  onDismissError?: () => void;
  onOpenAppointment: (appointmentId: string) => void;
  onOpenPerio: () => void;
  /** 038: opens the *Skin* tab from the header's skin chip. */
  onOpenSkin?: () => void;
  /** 021 US19: the file-type chip opens the coverage dialog. */
  onOpenCoverage?: () => void;
  /** 022 US5: the balance chip opens the *Billing* tab. */
  onOpenBilling?: () => void;
  /**
   * 021 smoke walk 1: the page has scrolled — one line (who the patient is and the alerts), the other FR-001 fields
   * behind *Show details*, the quick actions in the *More* menu.
   */
  condensed?: boolean;
}

/** What the condensed line keeps of the details line: who the patient is at a glance. */
const CONDENSED_META = new Set(['number', 'age', 'gender', 'phone']);

/** How an alert looks by what it means: an allergy is the one that can hurt the patient today (red, the kit's `danger` tone); chronic conditions, medicines, notes and repeated no-shows are what to keep in mind (amber, `warning`). The icon and the label say it too - colour is never the only signal. */
type AlertTone = 'danger' | 'warning';

/**
 * A clinical alert as a chip that lists its items (or says what it means) when pressed (ui §2). `wrap`: in the full header the chip shows every item on as many
 * lines as it needs - an allergy cut to "Penicill…" is no alert; in the one-line header it is cut to fit, and the press shows the rest.
 */
function AlertChip({ label, items, icon, detail, tone = 'danger', wrap = false }: { label: string; items: string[]; icon: ReactNode; detail?: string; tone?: AlertTone; wrap?: boolean }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Chip
        ref={anchor}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-tone={tone}
        tone={tone}
        className={wrap ? 'h-auto max-w-full whitespace-normal py-ds-1 text-start' : 'max-w-[min(280px,100%)]'}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="inline-flex shrink-0 [&>svg]:h-3.5 [&>svg]:w-3.5" aria-hidden="true">
          {icon}
        </span>
        <span className={wrap ? 'min-w-0 break-words' : 'truncate'}>
          <span className="font-semibold">{label}</span>
          {items.length > 0 && <>: {items.join(', ')}</>}
        </span>
      </Chip>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} label={label} placement="bottom">
        {items.length > 0 ? (
          <ul className="list-disc space-y-ds-1 ps-ds-5 text-md text-text">
            {items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : (
          <p className="max-w-[280px] text-md text-text">{detail}</p>
        )}
      </Popover>
    </>
  );
}

/** Renders the quick actions in a row (wide screens) or as the items of the *More* menu. */
function ActionList({ actions, layout, onDone }: { actions: HubAction[]; layout: 'row' | 'menu'; onDone?: () => void }) {
  const itemClass = layout === 'menu' ? 'w-full justify-start' : undefined;
  return (
    <>
      {actions.map((action) =>
        action.files ? (
          <FileTrigger
            key={action.id}
            name={action.files.name}
            accept={action.files.accept}
            multiple
            variant="secondary"
            size="sm"
            className={itemClass}
            onFiles={(files) => {
              action.files!.onFiles(files);
              onDone?.();
            }}
          >
            {action.icon}
            {action.label}
          </FileTrigger>
        ) : (
          <Button
            key={action.id}
            variant={action.variant ?? 'secondary'}
            size="sm"
            isLoading={action.busy}
            className={itemClass}
            onClick={() => {
              action.onClick?.();
              onDone?.();
            }}
          >
            {action.icon}
            {action.label}
          </Button>
        )
      )}
    </>
  );
}

/**
 * 021 contracts/ui.md §2 (FR-001, FR-009–FR-011): the patient hub's header — who the patient is, the alerts, the
 * next appointment and the periodontal status, and the quick actions (a *More* menu on narrow screens). The balance
 * has its place here once billing (022) exists; nothing of billing is shown before (FR-010). Condensed (the page has
 * scrolled), it is one line with *Show details* for the rest.
 */
export function PatientHubHeader({
  summary, actions, todays, error, onDismissError, onOpenAppointment, onOpenPerio, onOpenSkin, onOpenCoverage, onOpenBilling, condensed = false,
}: PatientHubHeaderProps) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { can, canFully } = usePermissions();
  const fmt = useFormatTime();
  const wide = useMediaQuery('(min-width: 768px)');
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  // Smoke walk 1: the details shown on request while condensed; back at the top they fold for the next time.
  const [details, setDetails] = useState(false);
  const [wasCondensed, setWasCondensed] = useState(condensed);
  if (wasCondensed !== condensed) {
    setWasCondensed(condensed);
    setMoreOpen(false); // its button moves (or goes) with the layout
    if (!condensed) setDetails(false);
  }
  const folded = condensed && !details;
  const { patient } = summary;
  const arabic = i18n.language.startsWith('ar');
  const locale = dateLocale(i18n.language);

  // Smoke walk 1: the reader's language first (the Arabic name in Arabic), the other one under it.
  const names = personNames(patient, i18n.language);
  const age = patient.date_of_birth ? ageParts(patient.date_of_birth.slice(0, 10), localToday()) : null;
  const dob = patient.date_of_birth ? new Date(`${patient.date_of_birth.slice(0, 10)}T00:00:00`).toLocaleDateString(locale) : null;
  const fullAge = age
    ? [t('patient_profile.age_years', { count: age.years }), t('patient_profile.age_months', { count: age.months }), t('patient_profile.age_days', { count: age.days })].join(t('patient_profile.age_sep'))
    : null;
  const dayFmt = (date: string) => new Date(`${date.slice(0, 10)}T00:00:00`).toLocaleDateString(locale);
  const personName = (p: patientsApi.SummaryPerson) => (arabic && p.name_ar ? p.name_ar : p.name);

  const alerts: { key: string; label: string; items: string[]; icon: ReactNode; tone: AlertTone }[] = [];
  if (patient.allergies?.length) alerts.push({ key: 'allergies', label: t('patient_profile.alert_allergies'), items: patient.allergies, icon: <AlertTriangle />, tone: 'danger' });
  if (patient.chronic_conditions?.length) alerts.push({ key: 'chronic', label: t('patient_profile.alert_chronic'), items: patient.chronic_conditions, icon: <ShieldAlert />, tone: 'warning' });
  if (patient.current_medications?.length) alerts.push({ key: 'medications', label: t('patient_profile.alert_medications'), items: patient.current_medications, icon: <Pill />, tone: 'warning' });
  // MVP v1.41 §7 rule 7 (audit 2026-10-25 CLN-01): medical notes (e.g. imported "on warfarin") — the chip opens the full text.
  const medicalNotes = patient.medical_notes?.trim();
  if (medicalNotes) alerts.push({ key: 'medical_notes', label: t('patient_profile.alert_medical_notes'), items: [medicalNotes], icon: <StickyNote />, tone: 'warning' });

  const next = summary.next_appointment;
  const perio = summary.perio;
  const bop = perio?.last_exam.summary?.bop_pct;
  const assessment = perio?.assessment ?? null;
  const recallPast = !!assessment?.next_recall_date && assessment.next_recall_date < localToday();

  // 021 US19 (FR-121): the file type — Cash without a coverage — with the card's status; an expired card is red.
  const coverage =
    summary.coverage === undefined
      ? undefined
      : summary.coverage && {
          file_type: summary.coverage.file_type,
          discount_pct: summary.coverage.discount_pct,
          company: summary.coverage.insurance_company,
          card_expiry: summary.coverage.card_expiry,
          status: summary.coverage.status,
        };
  const fileType = coverage !== undefined ? fileTypeLabel(coverage, t, arabic) : '';
  const cardNote = coverage ? expiryNote(coverage, t, arabic) : null;

  const meta = [
    { key: 'number', value: <span className="tabular-nums" dir="ltr">{patient.patient_number}</span> },
    // 026 (D21, FR-048a): never guessed — an incomplete patient's age shows as *Unknown*, not omitted.
    age
      ? { key: 'age', value: <span title={[fullAge, t('hub.header.born', { date: dob })].join(' · ')}>{t('patient_profile.age_years', { count: age.years })}</span> }
      : { key: 'age', value: <span>{t('patient_profile.age_unknown')}</span> },
    ...(patient.gender ? [{ key: 'gender', value: <span>{t(`add_patient.${patient.gender}`)}</span> }] : []),
    { key: 'phone', value: <span className="tabular-nums" dir="ltr">{patient.phone}</span> },
    ...(patient.national_id ? [{ key: 'national_id', value: <span>{t('hub.header.national_id', { value: patient.national_id })}</span> }] : []),
    // 026 (D21, FR-048): the clinic's old file number, shown in the identity details.
    ...(patient.previous_file_number ? [{ key: 'previous_file_number', value: <span>{t('hub.header.previous_file_number', { value: patient.previous_file_number })}</span> }] : []),
    // 021 US18 (FR-001): the nationality by its name in the reader's language; the file type (US19) is the chip below.
    ...(patient.nationality ? [{ key: 'nationality', value: <span title={t('previsit.nationality')}>{countryName(patient.nationality, arabic)}</span> }] : []),
  ];

  const metaLine = (items: typeof meta) => (
    <p className="flex flex-wrap items-center gap-x-ds-3 gap-y-ds-1 text-sm text-text-secondary">
      {items.map((item, i) => (
        <span key={item.key} className="inline-flex items-center gap-ds-3">
          {i > 0 && <span aria-hidden="true" className="h-3 w-px bg-border" />}
          {item.value}
        </span>
      ))}
    </p>
  );
  const statusBadge = patient.status !== 'active' && <Badge variant="danger">{t(`patients.status_${patient.status}`)}</Badge>;
  // 026 (D21, FR-048a): the one-click way in to finish an incomplete patient's details.
  const incompleteBadge = <IncompleteBadge patient={patient} />;
  const completeDetailsLink = (!patient.date_of_birth || !patient.gender) && can('patients', 'update') && (
    <Link to={`/patients/${patient.id}/edit?complete=1`} className="text-sm font-medium text-primary hover:underline">
      {t('patients.complete_details')}
    </Link>
  );
  // 053 phase 1b (MVP v1.51 §7, §28 RX20–RX21): "No known allergies" when the patient said so (never shown with allergies on the
  // list), the dated pregnancy flag, and "On course: <drug> until <date>" while an issued course runs.
  const noKnownAllergies = patient.allergy_status === 'none_known' && !patient.allergies?.length;
  const pregnancy = patient.pregnancy_status ?? null;
  const onCourse = summary.prescriptions?.on_course ?? [];
  const hasAlerts = alerts.length > 0 || !!patient.no_show_flag || noKnownAllergies || !!pregnancy || onCourse.length > 0;
  const alertChipsFor = (wrap: boolean) => (
    <>
      {alerts.map((alert) => (
        <AlertChip key={alert.key} label={alert.label} items={alert.items} icon={alert.icon} tone={alert.tone} wrap={wrap} />
      ))}
      {patient.no_show_flag && <AlertChip label={t('hub.header.no_show')} items={[]} detail={t('patient_profile.no_show_warning')} icon={<UserX />} tone="warning" wrap={wrap} />}
      {noKnownAllergies && (
        <Badge variant="success" className="inline-flex items-center gap-ds-1" data-testid="no-known-allergies">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          {t('patients.allergy_status.none_known')}
        </Badge>
      )}
      {pregnancy && (
        <Badge variant="warning" className="inline-flex items-center gap-ds-1" data-testid="pregnancy-flag">
          <Baby className="h-3.5 w-3.5" aria-hidden="true" />
          {t(`patients.pregnancy.statuses.${pregnancy}`)}
          {patient.pregnancy_status_on && ` · ${new Date(`${patient.pregnancy_status_on.slice(0, 10)}T00:00:00`).toLocaleDateString(locale)}`}
        </Badge>
      )}
      {onCourse.length > 0 && <OnCourseChip courses={onCourse} />}
    </>
  );
  // #407: the one action the code already marks as primary (Book appointment) stays on the compact line as a button; the
  // rest of the quick actions are one press away in *More*. Nothing is hard-coded here: an action that carries
  // `variant: 'primary'` is the one shown, and if none does the menu keeps them all, as before.
  // #407: what a clinic reads at a glance on a patient - the balance, the next appointment, the periodontal status and the
  // skin count. They are on the compact pinned line as well as in the full block: making the header one line must not lose
  // the numbers the page exists to show.
  // The balance is money, not a clinical reading: it stays in the full block, because on the compact line it was the chip that
  // took the pinned header past its budget at 1280.
  const balanceChip = (
    <>
    {summary.balance && onOpenBilling && (
            <BalanceChip balance={summary.balance} currency={user?.organization?.currency ?? 'SAR'} language={i18n.language} onOpen={onOpenBilling} />
          )}
    </>
  );
  const glanceChips = (
    <>
          {/* 022 US5 (FR-010): the balance — only where the summary carries it (Invoices Read). */}
                {next && (
            // v1.29 (audit AUD-20): another provider's appointment is shown; with own scope it does not open (404).
            <Chip
              aria-label={t('hub.header.next_appointment', { date: dayFmt(next.date), time: fmt(next.start_time), provider: personName(next.provider) })}
              disabled={!(canFully('appointments', 'read') || next.provider.id === user?.id)}
              onClick={() => onOpenAppointment(next.id)}
            >
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              {t('hub.header.next_appointment', { date: dayFmt(next.date), time: fmt(next.start_time), provider: personName(next.provider) })}
            </Chip>
          )}
          {perio && (
            <Chip onClick={onOpenPerio}>
              <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
              {t('hub.header.perio', { date: dayFmt(perio.last_exam.exam_date), bop: bop == null ? '—' : `${bop.toFixed(1)}%` })}
              {assessment?.stage && <Badge variant="info">{t('hub.header.stage_grade', { stage: assessment.stage, grade: assessment.grade ?? '—' })}</Badge>}
              {assessment?.next_recall_date && (
                <Badge variant={recallPast ? 'warning' : 'neutral'}>{t('hub.header.recall_due', { date: dayFmt(assessment.next_recall_date) })}</Badge>
              )}
            </Chip>
          )}
          {summary.skin && (
            <Chip onClick={onOpenSkin}>
              <ScanFace className="h-3.5 w-3.5" aria-hidden="true" />
              {t('hub.header.skin', { count: summary.skin.active })}
              {summary.skin.flagged > 0 && <Badge variant="danger">{t('hub.header.skin_flagged', { count: summary.skin.flagged })}</Badge>}
              {summary.skin.open_biopsies > 0 && <Badge variant="warning">{t('hub.header.skin_biopsies', { count: summary.skin.open_biopsies })}</Badge>}
            </Chip>
          )}
    </>
  );
  const primaryAction = actions.find((action) => action.variant === 'primary');
  const secondaryActions = primaryAction ? actions.filter((action) => action !== primaryAction) : actions;
  const moreMenu = (list: HubAction[]) => list.length > 0 && (
    <>
      <Button ref={moreRef} variant="secondary" size="sm" aria-expanded={moreOpen} aria-haspopup="dialog" onClick={() => setMoreOpen((v) => !v)}>
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        {t('hub.actions.more')}
      </Button>
      <Popover open={moreOpen} onClose={() => setMoreOpen(false)} anchor={moreRef} label={t('hub.actions.label')} placement="bottom">
        <div className="flex min-w-[220px] flex-col gap-ds-2">
          <ActionList actions={list} layout="menu" onDone={() => setMoreOpen(false)} />
        </div>
      </Popover>
    </>
  );
  // While condensed, the rest of the header (FR-001) is one press away — and folds again at the user's word.
  const detailsToggle = condensed && (
    <Button variant="ghost" size="sm" aria-expanded={details} onClick={() => setDetails((v) => !v)}>
      {details ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
      {t(details ? 'hub.header.hide_details' : 'hub.header.show_details')}
    </Button>
  );
  const errorAlert = error && (
    <Alert variant="error" onDismiss={onDismissError}>
      {error}
    </Alert>
  );

  // 021 smoke walk 1: once the page scrolls, one line — who the patient is (name, number, age, gender, phone, status)
  // and the clinical alerts — with *Show details* for the rest and the quick actions in the *More* menu.
  if (folded) {
    return (
      <div className="space-y-ds-2 pb-ds-2">
        <div className="flex flex-wrap items-center gap-x-ds-3 gap-y-ds-2">
          <ImageAvatar name={names.primary} size="sm" gender={patient.gender} src={patient.photo_url} />
          <h1 className="min-w-0 truncate text-lg font-semibold text-text">{names.primary}</h1>
          {statusBadge}
          {incompleteBadge}
          {completeDetailsLink}
          {metaLine(meta.filter((item) => CONDENSED_META.has(item.key)))}
          {hasAlerts && (
            <span className="contents" role="group" aria-label={t('hub.header.alerts')}>
              {alertChipsFor(false)}
            </span>
          )}
          <div className="flex flex-wrap items-center gap-ds-2">{glanceChips}</div>
          {detailsToggle}
          <div className="ms-auto flex flex-wrap items-center gap-ds-2" role="group" aria-label={t('hub.actions.label')}>
            {todays && (
              <Button size="sm" isLoading={todays.busy} onClick={todays.onStart} title={todays.text}>
                {todays.label}
              </Button>
            )}
            {primaryAction && <ActionList actions={[primaryAction]} layout="row" />}
            {moreMenu(secondaryActions)}
          </div>
        </div>
        {errorAlert}
      </div>
    );
  }

  return (
    <div className="space-y-ds-3 pb-ds-3">
      <div className="flex flex-wrap items-start gap-ds-4">
        {/* 021 US18 (FR-001): the patient's photo; 048 (MVP v1.46 §7 rule 12): the gender figure without one (initials
            when no gender is recorded). */}
        <ImageAvatar name={names.primary} size="lg" gender={patient.gender} src={patient.photo_url} />
        <div className="min-w-0 flex-1 space-y-ds-2">
          <div>
            <div className="flex flex-wrap items-center gap-x-ds-3 gap-y-ds-1">
              <h1 className="text-h2 text-text">{names.primary}</h1>
              {statusBadge}
              {incompleteBadge}
              {completeDetailsLink}
            </div>
            <SecondName names={names} />
          </div>
          {metaLine(meta)}
          {/* the clinical alerts have a row of their own, above the file type and the balance - a patient's allergy is never lost among the chips */}
          {hasAlerts && (
            <div className="flex flex-wrap items-center gap-ds-2" role="group" aria-label={t('hub.header.alerts')} data-testid="patient-alerts">
              {alertChipsFor(true)}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-ds-2">
            {coverage !== undefined && (
              <Chip
                aria-label={[t('coverage.chip.label', { value: fileType }), cardNote].filter(Boolean).join(' — ')}
                data-status={coverage?.status ?? 'valid'}
                tone={coverage ? STATUS_TONE[coverage.status] : undefined}
                className="max-w-[min(320px,100%)]"
                onClick={onOpenCoverage}
              >
                <Wallet className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {fileType}
                  {cardNote && <span className="font-semibold"> · {cardNote}</span>}
                </span>
              </Chip>
            )}
            {balanceChip}
            {glanceChips}
          </div>
        </div>
        <div className={cn('flex flex-wrap items-center gap-ds-2', wide ? 'max-w-[55%] justify-end' : 'w-full')} role="group" aria-label={t('hub.actions.label')}>
          {detailsToggle}
          {todays && (
            <div className="flex items-center gap-ds-2 rounded-sm border border-primary bg-primary-light px-ds-3 py-ds-1" data-testid="todays-appointment">
              <span className="text-sm text-text">{todays.text}</span>
              <Button size="sm" isLoading={todays.busy} onClick={todays.onStart}>
                {todays.label}
              </Button>
            </div>
          )}
          {wide ? <ActionList actions={actions} layout="row" /> : moreMenu(actions)}
        </div>
      </div>
      {errorAlert}
    </div>
  );
}

export default PatientHubHeader;
