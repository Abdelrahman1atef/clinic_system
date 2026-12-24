import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HelpCircle } from 'lucide-react';
import * as perioApi from '../../api/perio';
import type { PerioAssessment, PerioAssessmentReason, RecallInterval } from '../../api/perio';
import * as encountersApi from '../../api/encounters';
import * as catalogApi from '../../api/clinical-catalog';
import { Alert, Button, Card, Input, Popover, SegmentedControl, Select, useToast, type SelectOption } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { toothLabelOf } from '../dental/teeth';
import {
  CONFIRMABLE_FIELDS, DIAGNOSIS_OPTIONS, EXTENT_OPTIONS, GRADE_OPTIONS, RECALL_LABEL_KEY, STAGE_OPTIONS,
  findingCodeFor, isOverride, requiredFieldsFor, type ConfirmableField,
} from './assessment';

export interface PerioAssessmentCardProps {
  examId: string;
  patientId: string;
  /** US13 (T127) replaces this with the real PDF; here it is only a hook point. */
  onStabilityReport?: () => void;
}

type Draft = Record<ConfirmableField, string | null>;

const emptyDraft = (): Draft => ({ diagnosis: null, stage: null, extent: null, grade: null });

const optionsOf = (t: (k: string) => string, prefix: string, values: readonly string[]): SelectOption[] =>
  values.map((v) => ({ value: v, label: t(`perio.assessment.${prefix}_${v}`) }));

const RECALL_OPTIONS: RecallInterval[] = [3, 4, 6, 9, 12];

/**
 * 021 US11 (FR-071-078, contracts/ui.md §8): the suggested-vs-confirmed 2018 classification, risk factors and
 * recall interval of a completed exam. Shown on the exam page once the exam is completed.
 */
export function PerioAssessmentCard({ examId, patientId, onStabilityReport }: PerioAssessmentCardProps) {
  const { t, i18n } = useTranslation();
  const [labelMode] = useToothLabelMode();
  const toast = useToast();

  const [assessment, setAssessment] = useState<PerioAssessment | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  /** #427: held from the first read to the write, so a second press cannot record the finding twice. */
  const [adding, setAdding] = useState(false);

  // Risk-factor draft (edited, then saved explicitly so the suggestion recomputes once per change set).
  const [smoking, setSmoking] = useState<string | null>(null);
  const [diabetes, setDiabetes] = useState<string | null>(null);
  const [hba1c, setHba1c] = useState('');
  const [hba1cDate, setHba1cDate] = useState('');
  const [teethLostPerio, setTeethLostPerio] = useState('');
  const [boneLossPct, setBoneLossPct] = useState('');

  const [confirmDraft, setConfirmDraft] = useState<Draft>(emptyDraft());
  const [overrideReasons, setOverrideReasons] = useState<Record<string, string>>({});
  const [recallDraft, setRecallDraft] = useState<RecallInterval | null>(null);

  const [reasonField, setReasonField] = useState<ConfirmableField | null>(null);
  const reasonAnchor = useRef<HTMLButtonElement | null>(null);

  const [visitChoices, setVisitChoices] = useState<{ id: string; label: string }[] | null>(null);
  const [visitChoice, setVisitChoice] = useState('');

  const applyRow = (a: PerioAssessment) => {
    setAssessment(a);
    setSmoking(a.smoking);
    setDiabetes(a.diabetes);
    setHba1c(a.hba1c != null ? String(a.hba1c) : '');
    setHba1cDate(a.hba1c_date ?? '');
    setTeethLostPerio(a.teeth_lost_perio != null ? String(a.teeth_lost_perio) : '');
    setBoneLossPct(a.bone_loss_pct != null ? String(a.bone_loss_pct) : '');
    const defaults: Draft = {
      diagnosis: a.diagnosis ?? a.suggested.diagnosis,
      stage: a.stage ?? a.suggested.stage,
      extent: a.extent ?? a.suggested.extent,
      grade: a.grade ?? a.suggested.grade,
    };
    setConfirmDraft(defaults);
    setOverrideReasons(a.override_reasons ?? {});
    setRecallDraft(a.recall_interval_months ?? a.suggested.recall_interval_months);
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    perioApi
      .getAssessment(examId)
      .then((a) => active && applyRow(a))
      .catch(() => active && setAssessment(null))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [examId]);

  if (loading) return null;
  if (!assessment) return null;

  const saveRiskFactors = async () => {
    setSaving(true);
    try {
      const updated = await perioApi.updateAssessment(examId, {
        smoking: smoking as perioApi.SmokingStatus | null,
        diabetes: diabetes as perioApi.DiabetesStatus | null,
        hba1c: hba1c === '' ? null : Number(hba1c),
        hba1c_date: hba1cDate || null,
        teeth_lost_perio: teethLostPerio === '' ? null : Number(teethLostPerio),
        bone_loss_pct: boneLossPct === '' ? null : Number(boneLossPct),
      });
      applyRow(updated);
    } finally {
      setSaving(false);
    }
  };

  const setConfirm = (field: ConfirmableField, value: string | null) => {
    setConfirmDraft((prev) => ({ ...prev, [field]: value }));
    if (!isOverride(field, value, assessment.suggested)) {
      setOverrideReasons((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const confirm = async () => {
    const required = requiredFieldsFor(confirmDraft.diagnosis as PerioAssessment['diagnosis']);
    for (const field of required) {
      if (!confirmDraft[field]) {
        toast.show({ variant: 'error', message: t('perio.assessment.incomplete') });
        return;
      }
    }
    for (const field of CONFIRMABLE_FIELDS) {
      if (isOverride(field, confirmDraft[field], assessment.suggested) && !overrideReasons[field]?.trim()) {
        toast.show({ variant: 'error', message: t(`perio.assessment.${field}`) + ': ' + t('perio.assessment.override_reason') });
        return;
      }
    }
    setSaving(true);
    try {
      const updated = await perioApi.updateAssessment(examId, {
        diagnosis: confirmDraft.diagnosis as perioApi.PerioDiagnosisValue | null,
        stage: confirmDraft.stage as perioApi.PerioStageValue | null,
        extent: confirmDraft.extent as perioApi.PerioExtentValue | null,
        grade: confirmDraft.grade as perioApi.PerioGradeValue | null,
        override_reasons: Object.keys(overrideReasons).length > 0 ? overrideReasons : null,
        recall_interval_months: recallDraft,
        confirm: true,
      });
      applyRow(updated);
    } finally {
      setSaving(false);
    }
  };

  const addToFindings = async () => {
    const code = findingCodeFor(assessment);
    if (!code) return;
    setAdding(true);
    try {
      await recordFinding(code);
    } finally {
      setAdding(false);
    }
  };

  const recordFinding = async (code: string) => {
    const { items } = await encountersApi.list({ patient_id: patientId, status: 'in_progress' });
    if (items.length === 0) {
      toast.show({ variant: 'error', message: t('perio.assessment.add_to_findings_none') });
      return;
    }
    if (items.length > 1 && !visitChoice) {
      setVisitChoices(items.map((v) => ({ id: v.id, label: v.encounter_number })));
      return;
    }
    const encounterId = items.length === 1 ? items[0].id : visitChoice;
    const matches = await catalogApi.search(code, 'diagnosis');
    const match = matches.find((m) => m.code === code) ?? matches[0];
    await encountersApi.addDiagnosis(encounterId, match ? { catalog_item_id: match.id, certainty: 'confirmed' } : { name: code, code, kind: 'diagnosis', certainty: 'confirmed' });
    setVisitChoices(null);
    setVisitChoice('');
    toast.show({ variant: 'success', message: t('perio.assessment.add_to_findings_done') });
  };

  const reasonsFor = (field: string): PerioAssessmentReason[] => assessment.suggested.reasons.filter((r) => r.field === field);
  // Live walk 2026-10-20: the API names its rule (`P19.extent`) with the figures behind it — said in words here, never the
  // code. A reason without a sentence of ours is shown as the API wrote it.
  const reasonText = (r: PerioAssessmentReason): string => {
    const key = `perio.assessment.rules.${r.rule.replace(/^P19\./, '')}`;
    // Audit 2026-10-25 CLN-02: the API names a tooth by its stored number — said here in the reader's notation.
    const values = typeof r.values?.tooth === 'number' ? { ...r.values, tooth: toothLabelOf(r.values.tooth, labelMode) } : (r.values ?? {});
    return i18n.exists(key) ? t(key, values) : r.rule;
  };
  const missing = assessment.suggested.missing ?? [];

  return (
    <Card aria-label={t('perio.assessment.title')} className="space-y-ds-4">
      <h3 className="text-md font-semibold text-text">{t('perio.assessment.title')}</h3>

      <section className="space-y-ds-2">
        <h4 className="text-sm font-semibold text-text-secondary">{t('perio.assessment.risk_factors')}</h4>
        <SegmentedControl
          name="perio-assessment-smoking"
          label={t('perio.assessment.smoking')}
          value={smoking as 'none' | 'under_10' | 'ten_or_more' | null}
          onChange={(v) => setSmoking(v)}
          options={[
            { value: 'none', label: t('perio.assessment.smoking_none') },
            { value: 'under_10', label: t('perio.assessment.smoking_under_10') },
            { value: 'ten_or_more', label: t('perio.assessment.smoking_ten_or_more') },
          ]}
        />
        <SegmentedControl
          name="perio-assessment-diabetes"
          label={t('perio.assessment.diabetes')}
          value={diabetes as 'none' | 'hba1c_under_7' | 'hba1c_7_or_more' | null}
          onChange={(v) => setDiabetes(v)}
          options={[
            { value: 'none', label: t('perio.assessment.diabetes_none') },
            { value: 'hba1c_under_7', label: t('perio.assessment.diabetes_hba1c_under_7') },
            { value: 'hba1c_7_or_more', label: t('perio.assessment.diabetes_hba1c_7_or_more') },
          ]}
        />
        <div className="grid grid-cols-2 gap-ds-2">
          <Input
            name="perio-assessment-hba1c" label={t('perio.assessment.hba1c')} type="number" min={3} max={20} step={0.1}
            value={hba1c} onChange={(e) => setHba1c(e.target.value)}
          />
          <Input
            name="perio-assessment-hba1c-date" label={t('perio.assessment.hba1c_date')} type="date"
            value={hba1cDate} onChange={(e) => setHba1cDate(e.target.value)}
          />
          <Input
            name="perio-assessment-teeth-lost" label={t('perio.assessment.teeth_lost_perio')} type="number" min={0} max={32}
            value={teethLostPerio} onChange={(e) => setTeethLostPerio(e.target.value)}
          />
          <Input
            name="perio-assessment-bone-loss" label={t('perio.assessment.bone_loss_pct')} type="number" min={0} max={100}
            value={boneLossPct} onChange={(e) => setBoneLossPct(e.target.value)}
          />
        </div>
        <Button type="button" size="sm" variant="secondary" onClick={saveRiskFactors} disabled={saving}>
          {t('common.save')}
        </Button>
      </section>

      <section className="space-y-ds-2">
        {missing.length > 0 && (
          <Alert variant="info">
            <p>{t('perio.assessment.incomplete')}</p>
            <ul className="mt-ds-1 list-disc ps-ds-5">
              {missing.map((m) => (
                <li key={m}>{i18n.exists(`perio.assessment.missing_${m}`) ? t(`perio.assessment.missing_${m}`) : m}</li>
              ))}
            </ul>
          </Alert>
        )}
        {CONFIRMABLE_FIELDS.map((field) => {
          const suggestedValue = assessment.suggested[field];
          const options = optionsOf(
            t, field, field === 'diagnosis' ? DIAGNOSIS_OPTIONS : field === 'stage' ? STAGE_OPTIONS : field === 'extent' ? EXTENT_OPTIONS : GRADE_OPTIONS
          );
          const reasons = reasonsFor(field);
          const override = isOverride(field, confirmDraft[field], assessment.suggested);
          return (
            <div key={field} className="space-y-ds-1">
              <div className="flex items-center gap-ds-1">
                <Select
                  name={`perio-assessment-${field}`}
                  label={t(`perio.assessment.${field}`)}
                  value={confirmDraft[field] ?? ''}
                  onChange={(e) => setConfirm(field, e.target.value || null)}
                  options={options}
                  placeholder={t('perio.assessment.suggested')}
                />
                {reasons.length > 0 && (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      iconOnly
                      ref={field === reasonField ? reasonAnchor : undefined}
                      aria-label={t('perio.assessment.why')}
                      onClick={(e) => {
                        reasonAnchor.current = e.currentTarget;
                        setReasonField(field);
                      }}
                    >
                      <HelpCircle className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    <Popover open={reasonField === field} onClose={() => setReasonField(null)} anchor={reasonAnchor} label={t('perio.assessment.why')}>
                      <ul className="max-w-[260px] space-y-ds-1 text-sm text-text">
                        {reasons.map((r, i) => (
                          <li key={i}>{reasonText(r)}</li>
                        ))}
                      </ul>
                    </Popover>
                  </>
                )}
              </div>
              <p className="text-xs text-text-tertiary">
                {t('perio.assessment.suggested')}: {suggestedValue ? t(`perio.assessment.${field}_${suggestedValue}`) : t('perio.assessment.no_suggestion')}
              </p>
              {override && (
                <SuggestedTextarea
                  suggestions="perio_notes"
                  name={`perio-assessment-${field}-reason`}
                  label={t('perio.assessment.override_reason')}
                  placeholder={t('perio.assessment.override_reason_placeholder')}
                  value={overrideReasons[field] ?? ''}
                  onValueChange={(text) => setOverrideReasons((prev) => ({ ...prev, [field]: text }))}
                />
              )}
            </div>
          );
        })}
      </section>

      <section className="space-y-ds-2">
        <SegmentedControl
          name="perio-assessment-recall"
          label={t('perio.recall.choose')}
          value={recallDraft != null ? String(recallDraft) : null}
          onChange={(v) => setRecallDraft(v ? (Number(v) as RecallInterval) : null)}
          options={RECALL_OPTIONS.map((m) => ({ value: String(m), label: t(RECALL_LABEL_KEY[m]) }))}
        />
        <p className="text-xs text-text-tertiary">
          {assessment.next_recall_date ? t('perio.recall.next_date') + ': ' + assessment.next_recall_date : t('perio.recall.none')}
        </p>
      </section>

      <div className="flex flex-wrap items-center gap-ds-2">
        <Button type="button" onClick={confirm} disabled={saving}>
          {t('perio.assessment.confirm')}
        </Button>
        {assessment.status === 'confirmed' && assessment.confirmed_at && (
          <span className="text-xs text-text-tertiary">{t('perio.assessment.confirmed_on', { date: assessment.confirmed_at })}</span>
        )}
        <Button type="button" variant="secondary" onClick={addToFindings} disabled={adding || assessment.status !== 'confirmed' || !findingCodeFor(assessment)}>
          {t('perio.assessment.add_to_findings')}
        </Button>
        {onStabilityReport && (
          <Button type="button" variant="secondary" onClick={onStabilityReport}>
            {t('perio.assessment.stability_report')}
          </Button>
        )}
      </div>

      {visitChoices && (
        <div className="flex items-end gap-ds-2">
          <Select
            name="perio-assessment-visit"
            label={t('perio.assessment.add_to_findings_pick_visit')}
            value={visitChoice}
            onChange={(e) => setVisitChoice(e.target.value)}
            options={visitChoices.map((v) => ({ value: v.id, label: v.label }))}
            placeholder=""
          />
          <Button type="button" size="sm" onClick={addToFindings} disabled={adding || !visitChoice}>
            {t('perio.assessment.add_to_findings')}
          </Button>
        </div>
      )}
    </Card>
  );
}

export default PerioAssessmentCard;
