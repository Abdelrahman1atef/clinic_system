import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { History as HistoryIcon } from 'lucide-react';
import * as dentalApi from '../../api/dental';
import { isApiError } from '../../api/client';
import { TEETH, toothLabel, type LabelMode } from './teeth';
import { conditionText, workLabel } from './chartText';
import { MISSING_DETAILS } from './rules';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import {
  Alert, Badge, Button, DetailCard, SegmentedControl, Select, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, Textarea, useToast,
} from '../ui';

export interface ToothPanelProps {
  tooth: dentalApi.Tooth;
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

export function ToothPanel({ tooth, labelMode = 'universal', canWrite, onUpdated, onAddCondition, onEditCondition, onTreat, onPlan, onHistory }: ToothPanelProps) {
  const { t, i18n } = useTranslation();
  const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(i18n.language === 'ar' ? 'ar-SA' : 'en-GB');
  const { show } = useToast();
  const form = useFieldErrors();
  const [status, setStatus] = useState(tooth.status);
  const [notes, setNotes] = useState(tooth.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [savingStatus, setSavingStatus] = useState(false);
  const [savingCondition, setSavingCondition] = useState<string | null>(null);
  const [savingDetail, setSavingDetail] = useState(false);
  const [procedures, setProcedures] = useState<dentalApi.ToothProcedureItem[]>([]);
  const [loadingProcedures, setLoadingProcedures] = useState(true);

  useEffect(() => {
    setStatus(tooth.status);
    setNotes(tooth.notes ?? '');
    setLoadingProcedures(true);
    dentalApi.toothProcedures(tooth.id).then(setProcedures).catch(() => setProcedures([])).finally(() => setLoadingProcedures(false));
  }, [tooth.id, tooth.status, tooth.notes]);

  const saveTooth = async () => {
    setSaving(true);
    form.reset();
    try {
      const updated = await dentalApi.updateTooth(tooth.id, { status, notes: notes || undefined });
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
      const updated = await dentalApi.updateTooth(tooth.id, { status: next });
      show({ variant: 'success', message: t('dental.tooth_panel.status_saved', { tooth: label, status: t(`dental.tooth_status.${next}`) }) });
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
      const updated = await dentalApi.updateTooth(tooth.id, { missing_detail: next });
      show({ variant: 'success', message: t('dental.tooth_panel.saved') });
      onUpdated({ ...tooth, ...updated });
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSavingDetail(false);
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
        <Textarea
          name="tooth_notes"
          label={t('dental.tooth_panel.notes')}
          value={notes}
          disabled={!canWrite}
          onChange={(e) => setNotes(e.target.value)}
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
                    <TableCell>{p.procedure.provider ? `${p.procedure.provider.first_name} ${p.procedure.provider.last_name}` : '—'}</TableCell>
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
