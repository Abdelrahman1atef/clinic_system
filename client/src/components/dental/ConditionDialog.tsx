import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as dentalApi from '../../api/dental';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Checkbox, Modal, SegmentedControl, Select } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import SurfacePicker from './SurfacePicker';
import { CONDITION_TYPE_ORDER, TOOTH_SURFACES } from './teeth';
import {
  CARIES_DETAIL_CONDITIONS, ICDAS_CODES, IMPLANT_CONDITIONS, LESION_TYPES, LESION_TYPE_CONDITIONS, RADIOGRAPHIC_DEPTHS, detailsFor, normaliseSurfaceDetails,
  type ConditionDetail, type LesionType, type RadiographicDepth, type SurfaceDetails,
} from './rules';

export interface ConditionDialogProps {
  open: boolean;
  /** The tooth for a single add or edit; not needed in bulk mode. */
  tooth?: dentalApi.Tooth | null;
  /** When set the dialog edits this condition (FR-025); otherwise it adds a new one. */
  condition?: dentalApi.ToothCondition | null;
  /** Bulk mode (FR-029/FR-030): one whole-tooth condition on every listed tooth of the chart. */
  bulk?: { chartId: string; teeth: dentalApi.Tooth[] } | null;
  encounterId?: string;
  /** 016 R11: surfaces to start with when adding a condition to one tooth — set by a top-view click on the Advanced chart. */
  initialSurfaces?: string[];
  onClose: () => void;
  /** 021: what was saved carries the save's rule 19 contradiction `warnings` (translation keys) for the caller to show. */
  onSaved: (saved: dentalApi.SavedCondition | (dentalApi.ToothCondition[] & { warnings?: string[] })) => void;
}
const SEVERITIES: dentalApi.ToothConditionSeverity[] = ['mild', 'moderate', 'severe'];

interface Draft {
  condition: dentalApi.ToothConditionType;
  severity: dentalApi.ToothConditionSeverity;
  surfaces: string[];
  description: string;
  /** 021 US5 (FR-033–FR-034): the detail the type allows — '' = not specified. */
  detail: ConditionDetail | '';
  lesion_type: LesionType | '';
  surface_details: SurfaceDetails;
  secondary: boolean;
  under_crown: boolean;
}

const emptyDraft = (): Draft => ({
  condition: 'caries', severity: 'mild', surfaces: [], description: '', detail: '', lesion_type: '', surface_details: {}, secondary: false, under_crown: false,
});

const draftOf = (c: dentalApi.ToothCondition): Draft => ({
  condition: c.condition,
  severity: c.severity,
  surfaces: c.surfaces,
  description: c.description ?? '',
  detail: c.detail ?? '',
  lesion_type: c.lesion_type ?? '',
  surface_details: c.surface_details ?? {},
  secondary: c.secondary ?? false,
  under_crown: c.under_crown ?? false,
});

const isCaries = (condition: string) => (CARIES_DETAIL_CONDITIONS as readonly string[]).includes(condition);
const takesLesionType = (condition: string) => (LESION_TYPE_CONDITIONS as readonly string[]).includes(condition);

/** The per-surface rows of a caries: its surfaces, or — a whole-tooth caries — the surfaces that already carry values. */
const detailRowsOf = (draft: Draft): string[] =>
  draft.surfaces.length > 0 ? draft.surfaces : TOOTH_SURFACES.filter((s) => draft.surface_details[s] !== undefined);

/**
 * The detail part of a write (rules.ts table A.1): only what the type takes. A new condition sends what was given; an
 * edit sends every field of its type so values can be cleared; bulk sends the `detail` only.
 */
const detailPayload = (draft: Draft, mode: 'add' | 'edit' | 'bulk'): dentalApi.ConditionDetailInput => {
  const out: dentalApi.ConditionDetailInput = {};
  const edit = mode === 'edit';
  if (detailsFor(draft.condition).length > 0 && (draft.detail || edit)) out.detail = draft.detail || null;
  if (mode === 'bulk') return out;
  if (takesLesionType(draft.condition) && (draft.lesion_type || edit)) out.lesion_type = draft.lesion_type || null;
  if (isCaries(draft.condition)) {
    const rows = detailRowsOf(draft);
    const values = normaliseSurfaceDetails(Object.fromEntries(rows.map((s) => [s, draft.surface_details[s]])));
    if (values || edit) out.surface_details = values;
    if (draft.secondary || edit) out.secondary = draft.secondary;
    if (draft.under_crown || edit) out.under_crown = draft.under_crown;
  }
  return out;
};

export function ConditionDialog({ open, tooth, condition, bulk, encounterId, initialSurfaces, onClose, onSaved }: ConditionDialogProps) {
  const { t } = useTranslation();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState(emptyDraft);
  const editing = Boolean(condition);

  useEffect(() => {
    if (!open) return;
    form.reset();
    setDraft(
      condition
        ? draftOf(condition)
        : { ...emptyDraft(), surfaces: !bulk && tooth && initialSurfaces ? initialSurfaces.filter((s) => tooth.valid_surfaces.includes(s)) : [] },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, condition]);

  /** A new type keeps only the detail it allows. */
  const changeType = (next: dentalApi.ToothConditionType) =>
    setDraft((d) => ({
      ...d,
      condition: next,
      detail: d.detail && (detailsFor(next) as readonly string[]).includes(d.detail) ? d.detail : '',
      lesion_type: takesLesionType(next) ? d.lesion_type : '',
    }));

  /** Unticked surfaces lose their values; back to the whole tooth, the per-surface values go. */
  const changeSurfaces = (surfaces: string[]) =>
    setDraft((d) => ({
      ...d,
      surfaces,
      surface_details: Object.fromEntries(Object.entries(d.surface_details).filter(([s]) => surfaces.includes(s))),
    }));

  const setSurfaceValue = (surface: string, patch: { icdas?: number | null; radiographic_depth?: RadiographicDepth | null }) =>
    setDraft((d) => ({ ...d, surface_details: { ...d.surface_details, [surface]: { ...d.surface_details[surface], ...patch } } }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    form.reset();
    try {
      if (bulk) {
        const saved = await dentalApi.addConditionsBulk(bulk.chartId, {
          tooth_ids: bulk.teeth.map((t2) => t2.id),
          condition: draft.condition,
          severity: draft.severity,
          description: draft.description || undefined,
          encounter_id: encounterId,
          ...(detailPayload(draft, 'bulk') as { detail?: ConditionDetail }),
        });
        onSaved(saved);
        return;
      }
      const saved = condition
        ? await dentalApi.updateCondition(condition.id, {
            surfaces: draft.surfaces,
            severity: draft.severity,
            description: draft.description || null,
            ...detailPayload(draft, 'edit'),
          })
        : await dentalApi.addCondition(tooth!.id, {
            condition: draft.condition,
            severity: draft.severity,
            surfaces: draft.surfaces,
            description: draft.description || undefined,
            encounter_id: encounterId,
            ...detailPayload(draft, 'add'),
          });
      onSaved(saved);
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const details = detailsFor(draft.condition);
  const caries = !bulk && isCaries(draft.condition);
  // 021 US7 (MVP v1.16 §10 rule 16): peri-implant conditions are offered when every tooth in hand is an implant (an
  // edited condition always shows its own type).
  const onImplants = bulk ? bulk.teeth.length > 0 && bulk.teeth.every((t2) => t2.status === 'implant') : tooth?.status === 'implant';
  const offeredTypes = CONDITION_TYPE_ORDER.filter((c) => onImplants || !(IMPLANT_CONDITIONS as readonly string[]).includes(c) || c === condition?.condition);
  const rows = detailRowsOf(draft);
  const flagError = form.fieldErrors.secondary ?? form.fieldErrors.under_crown;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        bulk
          ? t('dental.condition_dialog.bulk_title', { count: bulk.teeth.length })
          : editing
            ? t('dental.condition_dialog.edit_title')
            : t('dental.condition_dialog.title')
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="condition-form" isLoading={saving}>{t('dental.condition_dialog.submit')}</Button>
        </>
      }
    >
      <form id="condition-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
          <Select
            name="condition"
            label={t('dental.condition_dialog.condition')}
            value={draft.condition}
            disabled={editing}
            error={form.fieldErrors.condition}
            onChange={(e) => changeType(e.target.value as dentalApi.ToothConditionType)}
            options={offeredTypes.map((c) => ({ value: c, label: t(`dental.condition_type.${c}`) }))}
          />
          {/* 014 P2 (S010-1): severity in one click. */}
          <SegmentedControl
            name="severity"
            label={t('dental.condition_dialog.severity')}
            value={draft.severity}
            error={form.fieldErrors.severity}
            onChange={(value) => value && setDraft({ ...draft, severity: value as dentalApi.ToothConditionSeverity })}
            options={SEVERITIES.map((s) => ({ value: s, label: t(`dental.condition_severity.${s}`) }))}
          />
        </div>
        {/* 021 US5 (FR-033): the detail the type allows; a periapical lesion also takes its lesion type. */}
        {(details.length > 0 || (!bulk && takesLesionType(draft.condition))) && (
          <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
            {details.length > 0 && (
              <Select
                name="detail"
                label={t(`dental.detail.label.${draft.condition}`)}
                value={draft.detail}
                error={form.fieldErrors.detail}
                onChange={(e) => setDraft({ ...draft, detail: e.target.value as ConditionDetail | '' })}
                options={[{ value: '', label: t('dental.detail.none') }, ...details.map((d) => ({ value: d, label: t(`dental.detail.values.${d}`) }))]}
              />
            )}
            {!bulk && takesLesionType(draft.condition) && (
              <Select
                name="lesion_type"
                label={t('dental.detail.lesion_type')}
                value={draft.lesion_type}
                error={form.fieldErrors.lesion_type}
                onChange={(e) => setDraft({ ...draft, lesion_type: e.target.value as LesionType | '' })}
                options={[{ value: '', label: t('dental.detail.none') }, ...LESION_TYPES.map((l) => ({ value: l, label: t(`dental.detail.lesion.${l}`) }))]}
              />
            )}
          </div>
        )}
        {bulk ? (
          <p className="text-md text-text-secondary" data-testid="bulk-whole-tooth">
            {t('dental.condition_dialog.bulk_whole_tooth')}
          </p>
        ) : (
          tooth && (
            <SurfacePicker
              toothNumber={tooth.tooth_number}
              value={draft.surfaces}
              onChange={changeSurfaces}
              conditions={tooth.conditions}
              excludeConditionId={condition?.id}
              label={t('dental.condition_dialog.surfaces')}
              error={form.fieldErrors.surfaces}
            />
          )
        )}
        {/* 021 US6 (FR-041): a filling defect names its surfaces; an open contact is on the mesial or distal side. */}
        {!bulk && (draft.condition === 'open_contact' || draft.condition === 'filling_defect') && (
          <p className="text-sm text-text-secondary" data-testid="surfaces-hint">
            {t(`dental.detail.surfaces_hint.${draft.condition}`)}
          </p>
        )}
        {/* 021 US5 (FR-034): a caries gets ICDAS and radiographic depth per surface, and the secondary / under-crown flags. */}
        {caries && (
          <div className="space-y-ds-3 rounded-md border border-border p-ds-3">
            <p className="text-md font-medium text-text">{t('dental.detail.surfaces_title')}</p>
            {rows.length === 0 ? (
              <p className="text-sm text-text-secondary">{t('dental.detail.whole_tooth_hint')}</p>
            ) : (
              <div className="space-y-ds-2" data-testid="caries-surface-detail">
                {rows.map((surface) => {
                  const values = draft.surface_details[surface];
                  const name = t(`dental.surface.${surface}`);
                  const fieldError = (part: string) => form.fieldErrors[`surface_details.${surface}.${part}`];
                  return (
                    <div key={surface} className="grid grid-cols-1 items-start gap-ds-2 sm:grid-cols-[8rem_1fr_1fr]" data-surface-row={surface}>
                      <span className="pt-ds-2 text-md text-text">{t('dental.detail.surface_name', { surface, name })}</span>
                      <Select
                        name={`icdas-${surface}`}
                        aria-label={t('dental.detail.icdas_for', { surface: name })}
                        value={values?.icdas != null ? String(values.icdas) : ''}
                        error={fieldError('icdas') ?? form.fieldErrors[`surface_details.${surface}`]}
                        onChange={(e) => setSurfaceValue(surface, { icdas: e.target.value === '' ? null : Number(e.target.value) })}
                        options={[
                          { value: '', label: t('dental.detail.icdas_not_recorded') },
                          ...ICDAS_CODES.map((code) => ({ value: String(code), label: t(`dental.detail.icdas_codes.${code}`) })),
                        ]}
                      />
                      <Select
                        name={`depth-${surface}`}
                        aria-label={t('dental.detail.depth_for', { surface: name })}
                        value={values?.radiographic_depth ?? ''}
                        error={fieldError('radiographic_depth')}
                        onChange={(e) => setSurfaceValue(surface, { radiographic_depth: (e.target.value || null) as RadiographicDepth | null })}
                        options={[
                          { value: '', label: t('dental.detail.depth_not_recorded') },
                          ...RADIOGRAPHIC_DEPTHS.map((depth) => ({ value: depth, label: t(`dental.detail.depths.${depth}`) })),
                        ]}
                      />
                    </div>
                  );
                })}
              </div>
            )}
            {form.fieldErrors.surface_details && <p className="text-sm text-danger">{form.fieldErrors.surface_details}</p>}
            <div className="flex flex-wrap gap-x-ds-5 gap-y-ds-2">
              <Checkbox
                name="secondary"
                label={t('dental.detail.secondary')}
                checked={draft.secondary}
                onChange={(e) => setDraft({ ...draft, secondary: e.target.checked })}
              />
              <Checkbox
                name="under_crown"
                label={t('dental.detail.under_crown')}
                checked={draft.under_crown}
                onChange={(e) => setDraft({ ...draft, under_crown: e.target.checked })}
              />
            </div>
            {flagError && <p className="text-sm text-danger">{flagError}</p>}
          </div>
        )}
        <SuggestedTextarea
          suggestions="examination_notes"
          name="description"
          label={t('dental.condition_dialog.description')}
          value={draft.description}
          onValueChange={(description) => setDraft({ ...draft, description })}
          rows={2}
        />
      </form>
    </Modal>
  );
}

export default ConditionDialog;
