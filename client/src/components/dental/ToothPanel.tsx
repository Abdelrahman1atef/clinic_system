import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { History as HistoryIcon } from 'lucide-react';
import * as dentalApi from '../../api/dental';
import { isApiError } from '../../api/client';
import { TEETH, toothLabel, type LabelMode } from './teeth';
import { conditionText, orthoTexts, workLabel } from './chartText';
import { MISSING_DETAILS, ORTHO_APPLIANCES, ORTHO_DRIFTS, ORTHO_VERTICALS } from './rules';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { joinName, namePair, personNames } from '../../utils/names';
import {
  Alert, Badge, Button, Checkbox, DetailCard, Popover, SegmentedControl, Select, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow,
  useToast,
} from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import { dateLocale } from '../../utils/date';

/** Audit CLN-04: a tooth write names the version of the tooth as the panel last read it - a tooth another user changed since answers 409. */
const versionOf = (tooth: { updated_at?: string }) => (tooth.updated_at ? { expected_updated_at: tooth.updated_at } : {});

export interface ToothPanelProps {
  tooth: dentalApi.Tooth;
  encounterId?: string;
  /** FR-026: the title follows the chart's label mode (Universal by default). */
  labelMode?: LabelMode;
  canWrite: boolean;
  onUpdated: (tooth: dentalApi.Tooth) => void;
  onAddCondition: () => void;
  onEditCondition: (condition: dentalApi.ToothCondition) => void;
  /** 015 R13: *Treat* on an untreated condition — shown only when given. */
  onTreat?: (condition: dentalApi.ToothCondition) => void;
  /** 015 R14: *Plan procedure* for this one tooth — shown only when given. */
  onPlan?: () => void;
  /** 021 US2 (FR-012): *History* — the tooth's whole history in a side sheet; shown only when given. */
  onHistory?: () => void;
}

const TOOTH_STATUSES: dentalApi.ToothStatus[] = ['present', 'missing', 'implant', 'impacted', 'unerupted'];
const CONDITION_STATUSES: dentalApi.ToothConditionStatus[] = ['active', 'treated', 'monitoring'];

const conditionBadgeVariant = (status: dentalApi.ToothConditionStatus) => (status === 'active' ? 'danger' : status === 'monitoring' ? 'warning' : 'success');
const procedureBadgeVariant = (status: string) => (status === 'cancelled' ? 'secondary' : 'success');
const NO_DETAIL = 'none';
/** 021 US7 (MVP v1.16 §10 rule 17): the mobility grades. */
const MOBILITY_GRADES = ['0', '1', '2', '3'] as const;

interface OrthoDraft {
  ortho_appliance: dentalApi.OrthoAppliance | '';
  ortho_drift: dentalApi.OrthoDrift | '';
  ortho_vertical: dentalApi.OrthoVertical | '';
  ortho_rotated: boolean;
}

const orthoDraftOf = (tooth: dentalApi.Tooth): OrthoDraft => ({
  ortho_appliance: tooth.ortho_appliance ?? '',
  ortho_drift: tooth.ortho_drift ?? '',
  ortho_vertical: tooth.ortho_vertical ?? '',
  ortho_rotated: tooth.ortho_rotated ?? false,
});

export function ToothPanel({ tooth, encounterId, labelMode = 'universal', canWrite, onUpdated, onAddCondition, onEditCondition, onTreat, onPlan, onHistory }: ToothPanelProps) {
  const { t, i18n } = useTranslation();
  const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language));
  const { show } = useToast();
  const form = useFieldErrors();
  const [status, setStatus] = useState(tooth.status);
  const [notes, setNotes] = useState(tooth.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [savingStatus, setSavingStatus] = useState(false);
  const [savingCondition, setSavingCondition] = useState<string | null>(null);
  const [savingDetail, setSavingDetail] = useState(false);
  const [savingMobility, setSavingMobility] = useState(false);
  // The tooth whose markers popover is open — another tooth in the panel closes it.
  const [orthoFor, setOrthoFor] = useState<string | null>(null);
  const orthoOpen = orthoFor === tooth.id;
  const [orthoDraft, setOrthoDraft] = useState<OrthoDraft>(() => orthoDraftOf(tooth));
  const [savingOrtho, setSavingOrtho] = useState(false);
  const orthoButton = useRef<HTMLButtonElement>(null);
  const [procedures, setProcedures] = useState<dentalApi.ToothProcedureItem[]>([]);
  const [loadingProcedures, setLoadingProcedures] = useState(true);

  useEffect(() => {
    setStatus(tooth.status);
    setNotes(tooth.notes ?? '');
    setLoadingProcedures(true);
    dentalApi.toothProcedures(tooth.id).then(setProcedures).catch(() => setProcedures([])).finally(() => setLoadingProcedures(false));
  }, [tooth.id, tooth.status, tooth.notes]);

  /** 021: a save's rule 19 warnings (translation keys), shown after its success message. */
  const showWarnings = (warnings: string[] | undefined) => {
    if (warnings && warnings.length > 0) show({ variant: 'warning', message: warnings.map((key) => t(key)).join(' ') });
  };

  const saveTooth = async () => {
    setSaving(true);
    form.reset();
    try {
      const updated = await dentalApi.updateTooth(tooth.id, { status, notes: notes || undefined, ...(encounterId ? { encounter_id: encounterId } : {}), ...versionOf(tooth) });
      show({ variant: 'success', message: t('dental.tooth_panel.saved') });
      onUpdated({ ...tooth, ...updated });
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  // 014 P2 (S010-2a): a status is one click and saves at once; a refusal puts the previous one back with the reason.
  const changeStatus = async (next: dentalApi.ToothStatus) => {
    if (next === status || savingStatus) return;
    const previous = status;
    setStatus(next);
    setSavingStatus(true);
    form.reset();
    try {
      const updated = await dentalApi.updateTooth(tooth.id, { status: next, ...(encounterId ? { encounter_id: encounterId } : {}), ...versionOf(tooth) });
      show({ variant: 'success', message: t('dental.tooth_panel.status_saved', { tooth: label, status: t(`dental.tooth_status.${next}`) }) });
      showWarnings(updated.warnings);
      onUpdated({ ...tooth, ...updated });
    } catch (err) {
      setStatus(previous);
      form.setFromError(err);
    } finally {
      setSavingStatus(false);
    }
  };

  // 021 US6 (MVP v1.16 §10): a missing tooth's socket or closed gap, one click, saved at once.
  const changeMissingDetail = async (value: string) => {
    const next = value === NO_DETAIL ? null : (value as dentalApi.MissingDetail);
    if (next === (tooth.missing_detail ?? null) || savingDetail) return;
    setSavingDetail(true);
    form.reset();
    try {
      const updated = await dentalApi.updateTooth(tooth.id, { missing_detail: next, ...(encounterId ? { encounter_id: encounterId } : {}), ...versionOf(tooth) });
      show({ variant: 'success', message: t('dental.tooth_panel.saved') });
      onUpdated({ ...tooth, ...updated });
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSavingDetail(false);
    }
  };

  // 021 US7 (MVP v1.16 §10 rule 17, FR-046): mobility 0–3 in one click (again on the chosen grade clears it), saved at once.
  const changeMobility = async (value: string | null) => {
    const next = value === null ? null : Number(value);
    if (next === (tooth.mobility ?? null) || savingMobility) return;
    setSavingMobility(true);
    form.reset();
    try {
      const updated = await dentalApi.updateTooth(tooth.id, { mobility: next, ...(encounterId ? { encounter_id: encounterId } : {}), ...versionOf(tooth) });
      show({ variant: 'success', message: t('dental.mobility.saved') });
      showWarnings(updated.warnings);
      onUpdated({ ...tooth, ...updated });
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSavingMobility(false);
    }
  };

  const openOrtho = () => {
    setOrthoDraft(orthoDraftOf(tooth));
    setOrthoFor(tooth.id);
  };

  // 021 US7 (rule 18, FR-047): the four markers in one write, from the *Orthodontics* popover.
  const saveOrtho = async () => {
    setSavingOrtho(true);
    form.reset();
    try {
      const updated = await dentalApi.updateTooth(tooth.id, {
        ...(encounterId ? { encounter_id: encounterId } : {}),
        ...versionOf(tooth),
        ortho_appliance: orthoDraft.ortho_appliance || null,
        ortho_drift: orthoDraft.ortho_drift || null,
        ortho_vertical: orthoDraft.ortho_vertical || null,
        ortho_rotated: orthoDraft.ortho_rotated,
      });
      show({ variant: 'success', message: t('dental.ortho.saved') });
      setOrthoFor(null);
      onUpdated({ ...tooth, ...updated });
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSavingOrtho(false);
    }
  };

  const changeConditionStatus = async (conditionId: string, next: dentalApi.ToothConditionStatus) => {
    setSavingCondition(conditionId);
    try {
      await dentalApi.updateCondition(conditionId, { status: next });
      show({ variant: 'success', message: t('dental.tooth_panel.condition_updated') });
      const refreshed = await dentalApi.listTeeth(tooth.dental_chart_id);
      const found = refreshed.find((x) => x.id === tooth.id);
      if (found) onUpdated(found);
    } catch (err) {
      // 013 B010-4: the server says why (e.g. a treated condition cannot go back) — show that, not a generic error.
      show({ variant: 'error', message: isApiError(err) ? (Object.values(err.fieldErrors)[0] ?? err.message) : t('errors.unexpected') });
    } finally {
      setSavingCondition(null);
    }
  };

  // Palmer brackets are notation: isolate them left-to-right inside an Arabic title (research R19).
  const label = labelMode === 'palmer' ? `\u2066${toothLabel(tooth, labelMode)}\u2069` : toothLabel(tooth, labelMode);

  // 021 US7: the latest mobility and where it comes from \u2014 the chart (when, by whom) or a completed perio exam.
  const latest = tooth.status === 'missing' ? null : (tooth.mobility_latest ?? null);
  const mobilitySource = (() => {
    if (!latest) return null;
    if (latest.source === 'perio') {
      return t('dental.mobility.from_perio', { date: latest.exam_date ? dateFmt(`${latest.exam_date}T00:00:00`) : dateFmt(latest.at) });
    }
    const by = latest.by ? namePair(latest.by.name, latest.by.name_ar, i18n.language).primary : null;
    return by ? t('dental.mobility.from_chart_by', { date: dateFmt(latest.at), name: by }) : t('dental.mobility.from_chart', { date: dateFmt(latest.at) });
  })();
  const orthoMarkers = orthoTexts(tooth, t);

  return (
    <div className="space-y-ds-5">
      <DetailCard
        title={t('dental.tooth_panel.title', { label })}
        actions={
          (onHistory || onPlan) && (
            <div className="flex flex-wrap items-center gap-ds-2">
              {onHistory && (
                <Button size="sm" variant="ghost" onClick={onHistory}>
                  <HistoryIcon className="h-4 w-4" aria-hidden="true" />
                  {t('toothHistory.open')}
                </Button>
              )}
              {onPlan && <Button size="sm" variant="secondary" onClick={onPlan}>{t('dental.plan_this_tooth')}</Button>}
            </div>
          )
        }
      >
        {form.banner && (
          <div className="md:col-span-2">
            <Alert variant="error">{form.banner}</Alert>
          </div>
        )}
        <div className="md:col-span-2">
          <SegmentedControl
            name="tooth_status"
            label={t('dental.tooth_panel.status')}
            wrap
            value={status}
            disabled={!canWrite || savingStatus}
            error={form.fieldErrors.status}
            onChange={(value) => value && void changeStatus(value as dentalApi.ToothStatus)}
            options={TOOTH_STATUSES.map((s) => ({ value: s, label: t(`dental.tooth_status.${s}`) }))}
          />
        </div>
        {status === 'missing' && tooth.status === 'missing' && (
          <div className="md:col-span-2">
            <SegmentedControl
              name="missing_detail"
              label={t('dental.missingDetail.label')}
              wrap
              value={tooth.missing_detail ?? NO_DETAIL}
              disabled={!canWrite || savingDetail}
              error={form.fieldErrors.missing_detail}
              onChange={(value) => value && void changeMissingDetail(value)}
              options={[NO_DETAIL, ...MISSING_DETAILS].map((d) => ({ value: d, label: t(`dental.missingDetail.${d}`) }))}
            />
          </div>
        )}
        {/* 021 US7 (FR-046): the latest mobility with its source; set on the chart in one click (not on a missing tooth). */}
        {tooth.status !== 'missing' && (
          <div className="space-y-ds-2 md:col-span-2">
            <p data-testid="tooth-mobility" className="text-md text-text">
              <span className="font-semibold">{latest ? t('dental.mobility.value', { value: latest.value }) : t('dental.mobility.none')}</span>
              {mobilitySource && <span className="block text-sm text-text-secondary">{mobilitySource}</span>}
            </p>
            {canWrite && (
              <SegmentedControl
                name="mobility"
                label={t('dental.mobility.set')}
                hint={t('dental.mobility.hint')}
                allowDeselect
                value={tooth.mobility != null ? String(tooth.mobility) : null}
                disabled={savingMobility}
                error={form.fieldErrors.mobility}
                onChange={(value) => void changeMobility(value)}
                options={MOBILITY_GRADES.map((grade) => ({ value: grade, label: grade }))}
              />
            )}
          </div>
        )}
        {/* 021 US7 (FR-047): the orthodontic markers, edited in a popover; listed even while the chart's ortho layer is hidden. */}
        {(tooth.status !== 'missing' || orthoMarkers.length > 0) && (
          <div className="flex flex-wrap items-center gap-ds-3 md:col-span-2">
            <p data-testid="tooth-ortho" className="text-md text-text">
              <span className="font-semibold">{t('dental.ortho.markers')}: </span>
              {orthoMarkers.length > 0 ? orthoMarkers.join(' · ') : t('dental.ortho.none')}
            </p>
            {canWrite && (
              <Button ref={orthoButton} size="sm" variant="secondary" aria-expanded={orthoOpen} onClick={openOrtho}>
                {t('dental.ortho.open')}
              </Button>
            )}
            <Popover open={orthoOpen} onClose={() => setOrthoFor(null)} anchor={orthoButton} label={t('dental.ortho.title')} trapFocus className="w-[300px]">
              <div className="space-y-ds-3">
                <Select
                  name="ortho_appliance"
                  label={t('dental.ortho.appliance')}
                  value={orthoDraft.ortho_appliance}
                  error={form.fieldErrors.ortho_appliance}
                  onChange={(e) => setOrthoDraft({ ...orthoDraft, ortho_appliance: e.target.value as OrthoDraft['ortho_appliance'] })}
                  options={[{ value: '', label: t('dental.ortho.no_value') }, ...ORTHO_APPLIANCES.map((v) => ({ value: v, label: t(`dental.ortho.appliances.${v}`) }))]}
                />
                <Select
                  name="ortho_drift"
                  label={t('dental.ortho.drift')}
                  value={orthoDraft.ortho_drift}
                  error={form.fieldErrors.ortho_drift}
                  onChange={(e) => setOrthoDraft({ ...orthoDraft, ortho_drift: e.target.value as OrthoDraft['ortho_drift'] })}
                  options={[{ value: '', label: t('dental.ortho.no_value') }, ...ORTHO_DRIFTS.map((v) => ({ value: v, label: t(`dental.ortho.drifts.${v}`) }))]}
                />
                <Select
                  name="ortho_vertical"
                  label={t('dental.ortho.vertical')}
                  value={orthoDraft.ortho_vertical}
                  error={form.fieldErrors.ortho_vertical}
                  onChange={(e) => setOrthoDraft({ ...orthoDraft, ortho_vertical: e.target.value as OrthoDraft['ortho_vertical'] })}
                  options={[{ value: '', label: t('dental.ortho.no_value') }, ...ORTHO_VERTICALS.map((v) => ({ value: v, label: t(`dental.ortho.verticals.${v}`) }))]}
                />
                <Checkbox
                  name="ortho_rotated"
                  label={t('dental.ortho.rotated')}
                  checked={orthoDraft.ortho_rotated}
                  onChange={(e) => setOrthoDraft({ ...orthoDraft, ortho_rotated: e.target.checked })}
                />
                <div className="flex justify-end gap-ds-2">
                  <Button size="sm" variant="secondary" onClick={() => setOrthoFor(null)}>{t('common.cancel')}</Button>
                  <Button size="sm" isLoading={savingOrtho} onClick={() => void saveOrtho()}>{t('dental.ortho.save')}</Button>
                </div>
              </div>
            </Popover>
          </div>
        )}
        <SuggestedTextarea
          suggestions="examination_notes"
          name="tooth_notes"
          label={t('dental.tooth_panel.notes')}
          value={notes}
          disabled={!canWrite}
          onValueChange={setNotes}
          rows={2}
        />
        {canWrite && (
          <div className="md:col-span-2">
            <Button onClick={saveTooth} isLoading={saving}>{t('dental.tooth_panel.save_notes')}</Button>
          </div>
        )}
      </DetailCard>

      <DetailCard title={t('dental.tooth_panel.conditions')} actions={canWrite && <Button size="sm" onClick={onAddCondition}>{t('dental.tooth_panel.add_condition')}</Button>}>
        <div className="md:col-span-2">
          {tooth.conditions.length === 0 ? (
            <p className="text-md text-text-secondary">{t('dental.tooth_panel.no_conditions')}</p>
          ) : (
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('dental.condition_dialog.condition')}</TableHeaderCell>
                  <TableHeaderCell>{t('dental.condition_dialog.severity')}</TableHeaderCell>
                  <TableHeaderCell>{t('common.status')}</TableHeaderCell>
                  <TableHeaderCell>{t('dental.tooth_panel.diagnosed')}</TableHeaderCell>
                  <TableHeaderCell>{t('dental.tooth_panel.recorded_by')}</TableHeaderCell>
                  <TableHeaderCell>{t('dental.procedure_columns.encounter')}</TableHeaderCell>
                  {(canWrite || onTreat) && (
                    <TableHeaderCell align="end">
                      <span className="sr-only">{t('common.actions')}</span>
                    </TableHeaderCell>
                  )}
                </TableRow>
              </TableHead>
              <TableBody>
                {tooth.conditions.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>{conditionText(c, t)}</TableCell>
                    <TableCell><Badge variant={c.severity === 'severe' ? 'danger' : c.severity === 'moderate' ? 'warning' : 'secondary'}>{t(`dental.condition_severity.${c.severity}`)}</Badge></TableCell>
                    <TableCell>
                      {canWrite ? (
                        <Select
                          name={`condition-status-${c.id}`}
                          aria-label={t('common.status')}
                          value={c.status}
                          disabled={savingCondition === c.id}
                          onChange={(e) => changeConditionStatus(c.id, e.target.value as dentalApi.ToothConditionStatus)}
                          options={CONDITION_STATUSES.map((s) => ({ value: s, label: t(`dental.condition_status.${s}`) }))}
                        />
                      ) : (
                        <Badge variant={conditionBadgeVariant(c.status)}>{t(`dental.condition_status.${c.status}`)}</Badge>
                      )}
                    </TableCell>
                    <TableCell>{dateFmt(c.diagnosed_at)}</TableCell>
                    <TableCell>{(c.recorder && personNames(c.recorder, i18n.language).primary) || '—'}</TableCell>
                    <TableCell>{c.encounter ? t('dental.tooth_panel.encounter', { number: c.encounter.encounter_number }) : '—'}</TableCell>
                    {(canWrite || onTreat) && (
                      <TableCell align="end">
                        {onTreat && c.status !== 'treated' && (
                          <Button variant="secondary" size="sm" onClick={() => onTreat(c)}>
                            {t('dental.treat')}
                          </Button>
                        )}
                        {canWrite && (
                          <Button variant="ghost" size="sm" onClick={() => onEditCondition(c)}>
                            {t('common.edit')}
                          </Button>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </DetailCard>

      {tooth.planned && tooth.planned.length > 0 && (
        <DetailCard title={t('dental.planned.title')}>
          <div className="md:col-span-2">
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('dental.planned.columns.plan')}</TableHeaderCell>
                  <TableHeaderCell>{t('dental.planned.columns.name')}</TableHeaderCell>
                  <TableHeaderCell>{t('dental.planned.columns.kind')}</TableHeaderCell>
                  <TableHeaderCell>{t('dental.planned.columns.surfaces')}</TableHeaderCell>
                  <TableHeaderCell>{t('dental.planned.columns.status')}</TableHeaderCell>
                  <TableHeaderCell>{t('dental.planned.columns.scheduled_date')}</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {tooth.planned.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <Link to={`/treatment-plans/${item.plan_id}`} className="text-primary hover:underline">
                        {item.plan_number}
                      </Link>
                    </TableCell>
                    <TableCell>{item.name}</TableCell>
                    <TableCell>{item.dental_kind ? t(`dental.procedure_kind.${item.dental_kind}`) : '—'}</TableCell>
                    <TableCell>{item.surfaces.join(', ') || '—'}</TableCell>
                    <TableCell><Badge variant="secondary">{t(`treatment_plan.item_status.${item.status}`)}</Badge></TableCell>
                    <TableCell>{item.scheduled_date ? dateFmt(item.scheduled_date) : '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </DetailCard>
      )}

      <DetailCard title={t('dental.tooth_panel.procedure_history')}>
        <div className="md:col-span-2">
          {!loadingProcedures && procedures.length === 0 ? (
            <p className="text-md text-text-secondary">{t('dental.tooth_panel.no_procedures')}</p>
          ) : (
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('dental.procedure_columns.date')}</TableHeaderCell>
                  <TableHeaderCell>{t('dental.procedure_columns.name')}</TableHeaderCell>
                  <TableHeaderCell>{t('dental.procedure_columns.kind')}</TableHeaderCell>
                  <TableHeaderCell>{t('dental.procedure_columns.status')}</TableHeaderCell>
                  <TableHeaderCell>{t('dental.procedure_columns.encounter')}</TableHeaderCell>
                  <TableHeaderCell>{t('dental.procedure_columns.provider')}</TableHeaderCell>
                  <TableHeaderCell>{t('dental.procedure_columns.surfaces')}</TableHeaderCell>
                  <TableHeaderCell>{t('dental.procedure_columns.material')}</TableHeaderCell>
                  <TableHeaderCell>{t('dental.procedure_columns.shade')}</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {procedures.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>{dateFmt(p.performed_at)}</TableCell>
                    <TableCell>{p.procedure.name}</TableCell>
                    <TableCell>
                      {workLabel(p.kind, undefined, t)}
                      {(p.covered_teeth?.length ?? 0) > 1 && (
                        <span className="block text-sm text-text-secondary" dir="ltr">
                          {t('dental.kind.covers', { teeth: (p.covered_teeth ?? []).map((n) => (TEETH.get(n) ? toothLabel(TEETH.get(n)!, labelMode) : String(n))).join(', ') })}
                        </span>
                      )}
                    </TableCell>
                    <TableCell><Badge variant={procedureBadgeVariant(p.procedure.status)}>{t(`encounter.procedure.status_${p.procedure.status}`)}</Badge></TableCell>
                    <TableCell>{p.procedure.encounter?.encounter_number ?? '—'}</TableCell>
                    <TableCell>{(p.procedure.provider && joinName([p.procedure.provider.first_name, p.procedure.provider.last_name])) || '—'}</TableCell>
                    <TableCell>{p.surfaces.join(', ') || '—'}</TableCell>
                    {/* 021 US6 (FR-038): the listed material by name; free text recorded before 021 (or for `other`) as recorded. */}
                    <TableCell data-testid={`procedure-material-${p.id}`}>
                      {p.material_code ? t(`dental.material.${p.material_code}`) : (p.material ?? '—')}
                      {p.parapulpal_pin && <span className="block text-sm text-text-secondary">{t('dental.kind.parapulpal_pin')}</span>}
                    </TableCell>
                    <TableCell>{p.shade ?? '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </DetailCard>
    </div>
  );
}

export default ToothPanel;
