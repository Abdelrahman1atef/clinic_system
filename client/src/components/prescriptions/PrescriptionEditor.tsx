import { useEffect, useState } from 'react';
import type { DocumentAssetSelection } from '../../api/users';
import { DocumentAssets } from '../visit-documents/DocumentAssets';
import { useTranslation } from 'react-i18next';
import { BookmarkPlus, FileText, Printer, ShieldAlert, Trash2 } from 'lucide-react';
import { isApiError } from '../../api/client';
import type { Drug } from '../../api/drug-catalog';
import type { PrescriptionSet } from '../../api/prescription-sets';
import {
  isUnacknowledged, prescriptionsApi, type AllergyStatus, type DraftInput, type Dosing, type Letterhead, type PaymentRoute, type Prescription, type PrintLanguage,
} from '../../api/prescriptions';
import { Alert, Badge, Button, Card, Input, SegmentedControl, useToast } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import { DiagnosisChips, type VisitDiagnosis } from './DiagnosisChips';
import { DrugCombobox } from './DrugCombobox';
import { ItemRow } from './ItemRow';
import { SafetyWarnings } from './SafetyWarnings';
import { SaveSetDialog } from './SaveSetDialog';
import { SetChips } from './SetChips';
import { allergiesLine, skippedText } from './labels';
import { inputOfLine, lineOfDrug, lineOfItem, lineOfTyped, type LineDraft } from './lines';
import { printPrescription } from './print';
import { highKeys, type Warning } from './safety';

const MAX_LINES = 10;

export interface PrescriptionEditorProps {
  encounterId: string;
  /** The draft being written, or `null` for a new one (created with its first drug). */
  draft: Prescription | null;
  visitDiagnoses: readonly VisitDiagnosis[];
  /** A new draft from *Prescribe* on a diagnosis row links that diagnosis. */
  initialDiagnosisIds?: readonly string[] | null;
  /** The patient's allergies as the visit shows them (the panel's allergies line). */
  allergies: readonly string[];
  /** Phase 1b (RX21): "None known" when the patient said so, else "Not recorded" for an empty list. */
  allergyStatus?: AllergyStatus | null;
  letterhead: Letterhead;
  /** RX3: whether the signed-in member may issue (a provider with a licence number). */
  issuer: { is_provider: boolean; has_license: boolean };
  canPrint: boolean;
  onSaved: (prescription: Prescription) => void;
  onIssued: (prescription: Prescription) => void;
  onDiscarded: (id: string) => void;
  /** Phase 1b (RX14): the child's dosing context — a weight-dosed line gets its hint, a picked drug its weight dose. */
  dosing?: Dosing | null;
  /** Phase 1b (RX14): *Record weight* — the visit's intake. */
  onRecordWeight?: () => void;
  /** Phase 1b (RX18): the caller's sets in the visit's order — chips on a new prescription. */
  sets?: readonly PrescriptionSet[];
  /** Phase 1b (RX18): a set was saved from this draft (the chips are read again). */
  onSetSaved?: (set: PrescriptionSet) => void;
  /** Phase 1b (RX18): Drug Catalog Write — *Save as my set* may keep it for the clinic. */
  canKeepClinicWide?: boolean;
}

/** `items[2].dose` → line 2, field `dose`. */
const lineErrors = (fieldErrors: Record<string, string>) => {
  const out: Record<number, Record<string, string>> = {};
  for (const [key, message] of Object.entries(fieldErrors)) {
    const m = /^items\[(\d+)\]\.(\w+)$/.exec(key);
    if (m) (out[Number(m[1])] ??= {})[m[2]] = message;
  }
  return out;
};

/**
 * 053 (MVP v1.51 §28 RX2–RX10, SC-001): a draft prescription — the visit's diagnoses as chips, the drug picker (ten most used on
 * focus: picking one creates or saves the draft, so its warnings come back at once), the lines, the warnings, the route and the
 * print language, notes — and **Issue and print** (it turns into **Issue anyway** while a high warning stands; one click records
 * the acknowledgement with an optional reason). Panel → drug → *Issue and print* = 3 clicks. Phase 1b: on a new prescription the
 * set chips come first (panel → chip → *Issue and print* = 3 clicks, RX18); *Save as my set* keeps the draft's drugs; a child's
 * weight-dosed line carries its hint and a picked drug starts at the weight dose (RX14).
 */
export function PrescriptionEditor({
  encounterId, draft, visitDiagnoses, initialDiagnosisIds, allergies, allergyStatus, letterhead, issuer, canPrint, onSaved, onIssued, onDiscarded,
  dosing, onRecordWeight, sets = [], onSetSaved, canKeepClinicWide = false,
}: PrescriptionEditorProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [savingSet, setSavingSet] = useState(false);
  const [pickingSet, setPickingSet] = useState<string | null>(null);
  const [lines, setLines] = useState<LineDraft[]>(() => draft?.items.map(lineOfItem) ?? []);
  const [diagnosisIds, setDiagnosisIds] = useState<string[] | null>(() => (draft ? draft.diagnoses.map((d) => d.diagnosis_id) : initialDiagnosisIds ? [...initialDiagnosisIds] : null));
  const [paymentRoute, setPaymentRoute] = useState<PaymentRoute | null>(draft?.payment_route ?? null);
  const [language, setLanguage] = useState<PrintLanguage | null>(draft?.print_language ?? null);
  const [notes, setNotes] = useState(draft?.notes ?? '');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<'save' | 'issue' | 'discard' | null>(null);
  const [assets, setAssets] = useState<DocumentAssetSelection>({});
  const [warnings, setWarnings] = useState<Warning[]>(draft?.warnings ?? []);
  const [ackReason, setAckReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<number, Record<string, string>>>({});

  // A saved answer (or another tab's edit) replaces what is shown, unless this editor holds unsaved changes.
  useEffect(() => {
    if (!draft || dirty) return;
    setLines(draft.items.map(lineOfItem));
    setDiagnosisIds(draft.diagnoses.map((d) => d.diagnosis_id));
    setPaymentRoute(draft.payment_route);
    setLanguage(draft.print_language);
    setNotes(draft.notes ?? '');
    setWarnings(draft.warnings);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.id, draft?.updated_at]);

  const high = highKeys(warnings);
  const canIssue = issuer.is_provider && issuer.has_license;
  const printLanguage: PrintLanguage = language ?? draft?.print_language ?? 'ar';

  const inputOf = (current: LineDraft[]): DraftInput => ({
    items: current.map(inputOfLine),
    ...(diagnosisIds !== null ? { diagnosis_ids: diagnosisIds } : {}),
    ...(paymentRoute ? { payment_route: paymentRoute } : {}),
    ...(language ? { print_language: language } : {}),
    notes: notes.trim() || null,
  });

  /** Creates the draft or saves it at the version it was read; answers the saved draft (with its warnings) or `null`. */
  const save = async (current: LineDraft[] = lines): Promise<Prescription | null> => {
    setError(null);
    setFieldErrors({});
    try {
      const saved = draft ? await prescriptionsApi.update(draft.id, draft.updated_at, inputOf(current)) : await prescriptionsApi.create(encounterId, inputOf(current));
      setDirty(false);
      setWarnings(saved.warnings);
      onSaved(saved);
      return saved;
    } catch (err) {
      if (isApiError(err)) {
        setFieldErrors(lineErrors(err.fieldErrors));
        setError(err.message);
      } else setError(t('errors.unexpected'));
      return null;
    }
  };

  const addLine = async (line: LineDraft, saveNow: boolean) => {
    if (lines.length >= MAX_LINES) {
      setError(t('prescriptions.panel.max_lines', { max: MAX_LINES }));
      return;
    }
    const next = [...lines, line];
    setLines(next);
    if (!saveNow) {
      setDirty(true);
      return;
    }
    setBusy('save');
    await save(next);
    setBusy(null);
  };

  /** A typed line still missing its form or regimen would refuse the save — the picked drug then waits for *Save draft*. */
  const incomplete = (all: LineDraft[]) => all.some((l) => !l.drug_catalog_item_id && (!l.generic_name.trim() || !l.form || !l.dose || !l.dose_unit || !l.frequency));

  // RX14: a child weighed in the last 30 days starts at the weight dose.
  const pick = (drug: Drug) => void addLine(lineOfDrug(drug, dosing), !incomplete(lines));

  /** RX18: one chip, one new draft from the set (the diagnosis of *Prescribe* linked); skipped lines are said. */
  const pickSet = async (set: PrescriptionSet) => {
    setPickingSet(set.id);
    setError(null);
    try {
      const created = await prescriptionsApi.create(encounterId, { set_id: set.id, ...(diagnosisIds !== null ? { diagnosis_ids: diagnosisIds } : {}) });
      if (created.skipped?.length) toast.show({ variant: 'warning', message: skippedText(created.skipped, t) });
      onSaved(created);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setPickingSet(null);
    }
  };

  /** The ICD-10 codes of the diagnoses linked to this draft — a set saved from it comes first for them. */
  const linkedCodes = visitDiagnoses.filter((d) => (diagnosisIds ?? []).includes(d.id) && d.code).map((d) => d.code as string);

  const issue = async () => {
    setBusy('issue');
    setError(null);
    const shown = high;
    try {
      const needsSave = !draft || dirty;
      const saved = needsSave ? await save() : null;
      if (needsSave && !saved) return;
      const current = (saved ?? draft) as Prescription;
      // The warnings on screen are the latest (a refused issue brings the server's current list).
      const currentWarnings = saved ? saved.warnings : warnings;
      const acknowledged = highKeys(currentWarnings);
      // RX10: a high warning the doctor has not seen yet (it came with this save) is shown first — never acknowledged unseen.
      if (acknowledged.some((key) => !shown.includes(key))) {
        setWarnings(currentWarnings);
        return;
      }
      const issued = await prescriptionsApi.issue(current.id, { ...assets, acknowledged, ack_reason: ackReason.trim() || null, expected_updated_at: current.updated_at });
      toast.show({ variant: 'success', message: t('prescriptions.panel.issued_toast', { number: issued.number }) });
      onIssued(issued);
      if (canPrint) await printPrescription(issued, letterhead);
    } catch (err) {
      if (isApiError(err) && isUnacknowledged(err.details)) {
        // The warnings changed since they were shown — show the new ones; the next click acknowledges them.
        setWarnings(err.details.warnings);
        setError(err.message);
      } else setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(null);
    }
  };

  const discard = async () => {
    if (!draft) {
      setLines([]);
      setDirty(false);
      return;
    }
    setBusy('discard');
    try {
      await prescriptionsApi.discard(draft.id);
      onDiscarded(draft.id);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(null);
    }
  };

  const toggleDiagnosis = (id: string) => {
    const base = diagnosisIds ?? [];
    setDiagnosisIds(base.includes(id) ? base.filter((d) => d !== id) : [...base, id]);
    setDirty(true);
  };

  return (
    <Card padding="none" className="space-y-ds-4 p-ds-4" data-testid="prescription-editor">
      <div className="flex flex-wrap items-center justify-between gap-ds-2 border-b border-border pb-ds-3">
        <div className="flex items-center gap-ds-2">
          <FileText className="h-5 w-5 text-primary" aria-hidden="true" />
          <h3 className="m-0 text-md font-semibold text-text">{draft ? t('prescriptions.panel.draft_title') : t('prescriptions.panel.new_prescription')}</h3>
        </div>
        {draft && <Badge variant="neutral">{t('prescriptions.statuses.draft')}</Badge>}
      </div>

      <div className="flex items-start gap-ds-2 rounded-md border border-warning/30 bg-warning-bg px-ds-3 py-ds-2">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        <p className="m-0 text-sm text-text">
          <span className="font-semibold">{t('prescriptions.panel.allergies')}: </span>
          {allergiesLine(allergies, t, allergyStatus)}
        </p>
      </div>
      <SafetyWarnings warnings={warnings} />

      {error && <Alert variant="error">{error}</Alert>}
      {!canIssue && (
        <Alert variant="info">{issuer.is_provider ? t('prescriptions.panel.license_hint') : t('prescriptions.panel.not_provider')}</Alert>
      )}

      <DiagnosisChips diagnoses={visitDiagnoses} selected={diagnosisIds ?? draft?.diagnoses.map((d) => d.diagnosis_id) ?? []} disabled={!!busy} onToggle={toggleDiagnosis} />

      {lines.length > 0 && (
        <ol className="m-0 list-none space-y-ds-3 p-0">
          {lines.map((line, index) => (
            <ItemRow
              key={line.key}
              line={line}
              position={index + 1}
              language={printLanguage}
              disabled={!!busy}
              errors={fieldErrors[index]}
              onChange={(changed) => {
                setLines((all) => all.map((l) => (l.key === line.key ? changed : l)));
                setDirty(true);
              }}
              onRemove={() => {
                setLines((all) => all.filter((l) => l.key !== line.key));
                setDirty(true);
              }}
              dosing={dosing}
              onRecordWeight={onRecordWeight}
            />
          ))}
        </ol>
      )}

      {/* RX18: a new prescription offers the sets first — one chip makes the whole draft. */}
      {!draft && lines.length === 0 && (
        <SetChips sets={sets} disabled={!!busy || !!pickingSet} busyId={pickingSet} onPick={(set) => void pickSet(set)} />
      )}

      {lines.length < MAX_LINES && <DrugCombobox disabled={!!busy || !!pickingSet} onPick={pick} onTyped={(name) => void addLine(lineOfTyped(name), false)} />}

      {high.length > 0 && (
        <Input
          name="prescription-ack-reason"
          label={t('prescriptions.panel.ack_reason')}
          hint={t('prescriptions.panel.ack_hint')}
          value={ackReason}
          maxLength={300}
          onChange={(e) => setAckReason(e.target.value)}
        />
      )}

      <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
        <SegmentedControl<PaymentRoute>
          name="prescription-payment-route"
          size="sm"
          label={t('prescriptions.panel.payment_route')}
          value={paymentRoute ?? draft?.payment_route ?? null}
          disabled={!!busy}
          onChange={(value) => {
            if (!value) return;
            setPaymentRoute(value);
            setDirty(true);
          }}
          options={(['cash', 'insurance'] as const).map((value) => ({ value, label: t(`prescriptions.payment_routes.${value}`) }))}
        />
        <SegmentedControl<PrintLanguage>
          name="prescription-print-language"
          size="sm"
          label={t('prescriptions.panel.print_language')}
          value={printLanguage}
          disabled={!!busy}
          onChange={(value) => {
            if (!value) return;
            setLanguage(value);
            setDirty(true);
          }}
          options={(['ar', 'en'] as const).map((value) => ({ value, label: t(`prescriptions.languages.${value}`) }))}
        />
      </div>
      <SuggestedTextarea
        suggestions="prescription_notes"
        name="prescription-notes"
        label={t('prescriptions.panel.notes')}
        value={notes}
        maxLength={500}
        rows={2}
        disabled={!!busy}
        onValueChange={(value) => {
          setNotes(value);
          setDirty(true);
        }}
      />

      {canIssue && <DocumentAssets onSelect={setAssets} selection={assets} />}
      <div className="flex flex-wrap items-center justify-end gap-ds-2 border-t border-border pt-ds-3">
        <Button variant="ghost" size="sm" className="hover:text-danger" isLoading={busy === 'discard'} disabled={!!busy && busy !== 'discard'} onClick={() => void discard()}>
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          {t('prescriptions.panel.discard')}
        </Button>
        {(dirty || !draft) && lines.length > 0 && (
          <Button variant="secondary" size="sm" isLoading={busy === 'save'} disabled={!!busy && busy !== 'save'} onClick={() => void (async () => {
            setBusy('save');
            await save();
            setBusy(null);
          })()}>
            {t('prescriptions.panel.save_draft')}
          </Button>
        )}
        {/* RX18: *Save as my set* — the drugs and their regimens under a name, first for the linked diagnoses' codes. */}
        {lines.length > 0 && !incomplete(lines) && (
          <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => setSavingSet(true)} data-testid="save-as-set">
            <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
            {t('prescriptions.sets.save_as_mine')}
          </Button>
        )}
        <Button
          variant={high.length > 0 ? 'danger' : 'primary'}
          isLoading={busy === 'issue'}
          disabled={!canIssue || lines.length === 0 || (!!busy && busy !== 'issue')}
          onClick={() => void issue()}
          data-testid="issue-prescription"
        >
          {high.length > 0 ? <ShieldAlert className="h-4 w-4" aria-hidden="true" /> : <Printer className="h-4 w-4" aria-hidden="true" />}
          {high.length > 0 ? t('prescriptions.panel.issue_anyway') : canPrint ? t('prescriptions.panel.issue_and_print') : t('prescriptions.panel.issue')}
        </Button>
      </div>

      {savingSet && (
        <SaveSetDialog
          open
          lines={lines}
          diagnosisCodes={linkedCodes}
          canKeepClinicWide={canKeepClinicWide}
          onClose={() => setSavingSet(false)}
          onSaved={(set) => {
            setSavingSet(false);
            onSetSaved?.(set);
          }}
        />
      )}
    </Card>
  );
}

export default PrescriptionEditor;
