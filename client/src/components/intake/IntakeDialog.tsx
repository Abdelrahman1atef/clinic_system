import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ExternalLink } from 'lucide-react';
import { intakeApi, type GlucoseTiming, type Intake, type IntakeInput } from '../../api/intake';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { usePermissions } from '../../hooks/usePermissions';
import { Alert, Button, Input, Modal, SegmentedControl, useToast } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import {
  GLUCOSE_TIMINGS, INTAKE_FIELDS, INTAKE_FIELD_NAMES, MAX_INTAKE_NOTES, bmi, formatIntakeNumber, isEmptyIntake, isValidIntakeValue, parseNumber,
  rangeHint, type IntakeFieldName,
} from './intake';

export interface IntakeDialogProps {
  open: boolean;
  onClose: () => void;
  /** Where the intake is saved: the patient's appointment (front desk) or the visit (doctor, assistant). */
  target: { kind: 'appointment' | 'encounter'; id: string };
  patient: { id: string; name: string };
  /** The recorded intake to edit, or `null` for the first save. */
  initial: Intake | null;
  onSaved: (intake: Intake) => void;
}

type Typed = Record<IntakeFieldName, string>;

const blank = (): Typed => Object.fromEntries(INTAKE_FIELD_NAMES.map((field) => [field, ''])) as Typed;

const typedOf = (intake: Intake | null): Typed =>
  intake ? (Object.fromEntries(INTAKE_FIELD_NAMES.map((field) => [field, intake[field] === null ? '' : String(intake[field])])) as Typed) : blank();

/** The fields after the blood-pressure pair, in the contract's order (blood sugar carries the timing control). */
const SINGLE_FIELDS: readonly IntakeFieldName[] = ['pulse', 'respiratory_rate', 'temperature', 'oxygen_saturation', 'blood_glucose', 'weight', 'height'];

/**
 * contracts/ui.md §1 — record or edit an intake: nine optional values, the blood-sugar mark, a note and the live
 * body-mass index. Ranges come from `INTAKE_FIELDS` (the same table the server validates with), so a typing mistake
 * is refused on its field before anything is sent.
 */
export function IntakeDialog({ open, onClose, target, patient, initial, onSaved }: IntakeDialogProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const form = useFieldErrors();
  const { can } = usePermissions();
  const systolicRef = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState<Typed>(() => typedOf(initial));
  const [timing, setTiming] = useState<GlucoseTiming>(initial?.glucose_timing ?? 'random');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [localErrors, setLocalErrors] = useState<Partial<Record<IntakeFieldName, string>>>({});
  const [emptyError, setEmptyError] = useState(false);
  const [saving, setSaving] = useState(false);

  // Starts from the recorded intake each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    setTyped(typedOf(initial));
    setTiming(initial?.glucose_timing ?? 'random');
    setNotes(initial?.notes ?? '');
    setLocalErrors({});
    setEmptyError(false);
    form.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial?.id]);

  const numbers = Object.fromEntries(INTAKE_FIELD_NAMES.map((field) => [field, parseNumber(typed[field])])) as Record<IntakeFieldName, number | null>;
  const liveBmi = bmi(numbers.weight, numbers.height);
  const hasGlucose = typed.blood_glucose.trim() !== '';

  const change = (field: IntakeFieldName, value: string) => {
    setTyped((current) => ({ ...current, [field]: value }));
    setLocalErrors((current) => {
      if (!(field in current)) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
    form.clearField(field);
    setEmptyError(false);
  };

  const errorOf = (field: IntakeFieldName) => localErrors[field] ?? form.fieldErrors[field];

  /** The field checks of the server, before sending: ranges, decimals and diastolic below systolic. */
  const check = (): Partial<Record<IntakeFieldName, string>> => {
    const errors: Partial<Record<IntakeFieldName, string>> = {};
    for (const field of INTAKE_FIELD_NAMES) {
      const value = numbers[field];
      if (value !== null && !isValidIntakeValue(field, value)) {
        const rule = INTAKE_FIELDS[field];
        errors[field] = t('intake.out_of_range', { field: t(`intake.fields.${field}`), min: formatIntakeNumber(rule.min), max: formatIntakeNumber(rule.max) });
      }
    }
    if (!errors.systolic && !errors.diastolic && numbers.systolic !== null && numbers.diastolic !== null && numbers.diastolic >= numbers.systolic) {
      errors.diastolic = t('intake.diastolic_below_systolic');
    }
    return errors;
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (saving) return;
    form.reset();
    const errors = check();
    setLocalErrors(errors);
    if (Object.keys(errors).length > 0) {
      setEmptyError(false);
      return;
    }
    const note = notes.trim();
    const input: IntakeInput = {
      ...numbers,
      glucose_timing: numbers.blood_glucose === null ? null : timing,
      notes: note === '' ? null : note,
      // Audit CLN-04: an edit names the version it started from - values another user saved since are not overwritten.
      ...(initial?.updated_at ? { expected_updated_at: initial.updated_at } : {}),
    };
    if (isEmptyIntake(input)) {
      setEmptyError(true);
      return;
    }
    setEmptyError(false);
    setSaving(true);
    try {
      const saved = target.kind === 'appointment' ? await intakeApi.saveForAppointment(target.id, input) : await intakeApi.saveForEncounter(target.id, input);
      toast.show({ variant: 'success', message: t('intake.saved') });
      onSaved(saved);
      onClose();
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  /** Enter in a value field saves (the note keeps Enter for a new line). */
  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    void submit();
  };

  const numberInput = (field: IntakeFieldName, ref?: typeof systolicRef) => (
    <Input
      ref={ref}
      id={`intake-${field}`}
      name={field}
      inputMode="decimal"
      autoComplete="off"
      label={t(`intake.fields.${field}`)}
      hint={rangeHint(field, t)}
      value={typed[field]}
      error={errorOf(field)}
      onChange={(e) => change(field, e.target.value)}
    />
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initial ? t('intake.edit') : t('intake.record')}
      size="lg"
      initialFocusRef={systolicRef}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="intake-form" isLoading={saving}>{t('common.save')}</Button>
        </>
      }
    >
      <div className="mb-ds-4 flex flex-wrap items-center justify-between gap-ds-2">
        <p className="text-md font-semibold text-text">{patient.name}</p>
        {/* FR-013: allergies, chronic conditions and medications stay in the patient file — a new tab keeps what was typed here. */}
        {can('patients', 'read') && (
          <Link
            to={`/patients/${patient.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-ds-1 text-sm text-primary underline-offset-2 hover:underline"
          >
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            {t('intake.patient_file')}
          </Link>
        )}
      </div>

      <form id="intake-form" onSubmit={submit} onKeyDown={onKeyDown} className="space-y-ds-4" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        {emptyError && <Alert variant="error">{t('intake.empty')}</Alert>}

        <div role="group" aria-labelledby="intake-blood-pressure-label">
          <p id="intake-blood-pressure-label" className="mb-[6px] text-sm font-semibold text-text">{t('intake.fields.blood_pressure')}</p>
          <div dir="ltr" className="flex items-start gap-ds-2">
            {numberInput('systolic', systolicRef)}
            <span aria-hidden="true" className="pt-[34px] text-lg text-text-secondary">/</span>
            {numberInput('diastolic')}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          {SINGLE_FIELDS.map((field) =>
            field === 'blood_glucose' ? (
              <div key={field} className="space-y-ds-2">
                {numberInput(field)}
                <SegmentedControl
                  name="glucose_timing"
                  aria-label={t('intake.glucose_timing.label')}
                  options={GLUCOSE_TIMINGS.map((value) => ({ value, label: t(`intake.glucose_timing.${value}`) }))}
                  value={timing}
                  onChange={(value) => setTiming(value ?? 'random')}
                  disabled={!hasGlucose}
                  error={form.fieldErrors.glucose_timing}
                />
              </div>
            ) : (
              <div key={field}>{numberInput(field)}</div>
            )
          )}
        </div>

        <p className="text-md text-text">
          <span className="font-semibold">{t('intake.bmi')}: </span>
          <span data-testid="intake-bmi" className={liveBmi === null ? 'text-text-secondary' : undefined}>
            {liveBmi === null ? t('intake.bmi_missing') : formatIntakeNumber(liveBmi)}
          </span>
        </p>

        <SuggestedTextarea
          suggestions="intake_note"
          id="intake-notes"
          name="notes"
          label={t('intake.fields.notes')}
          value={notes}
          maxLength={MAX_INTAKE_NOTES}
          error={form.fieldErrors.notes}
          onValueChange={(next) => {
            setNotes(next);
            setEmptyError(false);
          }}
          rows={2}
        />
      </form>
    </Modal>
  );
}

export default IntakeDialog;
