import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarPlus, Pencil } from 'lucide-react';
import * as treatmentPlansApi from '../../api/treatment-plans';
import type { PlanDetail, PlanSession } from '../../api/treatment-plans';
import { ApiError, isApiError } from '../../api/client';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { dateLocale } from '../../utils/date';
import { Alert, Badge, Button, Card, Input, Modal, Textarea } from '../ui';

const STATE_VARIANT: Record<PlanSession['state'], 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  booked: 'info', in_progress: 'warning', completed: 'success', cancelled: 'neutral', no_show: 'neutral',
};

/** Plans that accept sessions and an estimate (MVP v1.56 §11): Accepted or In progress, or still being prepared. */
const OPEN_FOR_ESTIMATE = ['draft', 'presented', 'accepted', 'in_progress'];
const OPEN_FOR_BOOKING = ['accepted', 'in_progress'];

interface Props {
  plan: PlanDetail;
  /** Treatment Plans Write — may change the estimate. */
  canWrite: boolean;
  /** Appointments Create — may book a session. */
  canBook: boolean;
  onChanged: (plan: PlanDetail) => void;
  onBook: () => void;
}

/**
 * 056 (MVP v1.56 §11, FR-001 / FR-003 / FR-006; owner decisions 2026-10-30 #4, #7, #10): the plan's sessions — the doctor's estimate
 * (a medical reason is asked only when raising it after acceptance; every change is audited), the computed list of visits, booked
 * sessions and greyed cancelled ones, and *Book session*. Nothing here changes the plan's prices or status.
 */
export function SessionsCard({ plan, canWrite, canBook, onChanged, onBook }: Props) {
  const { t, i18n } = useTranslation();
  const [editing, setEditing] = useState(false);
  const expected = plan.expected_session_count ?? null;
  const sessions = plan.sessions ?? [];
  const total = plan.sessions_total ?? null;
  const day = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString(dateLocale(i18n.language === 'ar' ? 'ar' : 'en'), { day: 'numeric', month: 'short' });

  return (
    <Card
      title={t('treatmentSessions.title')}
      actions={
        <div className="flex items-center gap-ds-2">
          {canWrite && OPEN_FOR_ESTIMATE.includes(plan.status) && (
            <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
              <Pencil className="h-4 w-4" aria-hidden="true" />
              {t('treatmentSessions.edit')}
            </Button>
          )}
          {canBook && OPEN_FOR_BOOKING.includes(plan.status) && (
            <Button size="sm" onClick={onBook}>
              <CalendarPlus className="h-4 w-4" aria-hidden="true" />
              {t('treatmentSessions.book')}
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-ds-3">
        <p className="text-md text-text" data-testid="sessions-summary">
          {expected === null
            ? t('treatmentSessions.not_estimated')
            : t('treatmentSessions.summary', { done: plan.sessions_done ?? 0, total: total ?? expected, booked: plan.sessions_booked ?? 0 })}
        </p>
        {plan.session_count_reason && <p className="text-sm text-text-secondary">{t('treatmentSessions.last_reason', { reason: plan.session_count_reason })}</p>}
        {sessions.length === 0 ? (
          <p className="text-sm text-text-secondary">{t('treatmentSessions.none')}</p>
        ) : (
          <ul className="divide-y divide-border" aria-label={t('treatmentSessions.title')}>
            {sessions.map((s, i) => {
              const date = s.appointment?.date ?? null;
              return (
                <li key={s.encounter?.id ?? s.appointment?.id ?? i} className={s.number === null ? 'flex flex-wrap items-center gap-ds-3 py-ds-2 opacity-60' : 'flex flex-wrap items-center gap-ds-3 py-ds-2'}>
                  <span className="font-semibold text-text tabular-nums">
                    {s.number === null ? '—' : total === null ? t('treatmentSessions.label_plain', { number: s.number }) : t('treatmentSessions.label', { number: s.number, total: Math.max(total, s.number) })}
                  </span>
                  <Badge variant={STATE_VARIANT[s.state]}>{t(`treatmentSessions.states.${s.state}`)}</Badge>
                  {date && <span className="text-sm text-text-secondary">{day(date)} · {s.appointment?.start_time}</span>}
                  {s.encounter && <span className="text-sm text-text-secondary" dir="ltr">{s.encounter.encounter_number}</span>}
                  {s.procedures.length > 0 && <span className="text-sm text-text-secondary">{s.procedures.map((p) => p.name).join(', ')}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {editing && <ExpectedSessionsDialog plan={plan} onClose={() => setEditing(false)} onSaved={(saved) => { setEditing(false); onChanged(saved); }} />}
    </Card>
  );
}

function ExpectedSessionsDialog({ plan, onClose, onSaved }: { plan: PlanDetail; onClose: () => void; onSaved: (plan: PlanDetail) => void }) {
  const { t } = useTranslation();
  const [count, setCount] = useState(plan.expected_session_count == null ? '' : String(plan.expected_session_count));
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const previous = plan.expected_session_count ?? null;
  const next = count.trim() === '' ? null : Number(count);
  const open = plan.status === 'accepted' || plan.status === 'in_progress';
  // The reason is asked only when raising an estimate that already exists after acceptance (MVP v1.56 §11 rule 17).
  const needsReason = open && previous !== null && next !== null && next > previous;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    if (next !== null && (!Number.isInteger(next) || next < 1 || next > 50)) {
      setFromError(new ApiError(400, t('errors.validation_failed'), { expected_session_count: t('treatmentSessions.count_invalid') }));
      return;
    }
    if (needsReason && reason.trim().length < 3) {
      setFromError(new ApiError(400, t('errors.validation_failed'), { reason: t('treatmentSessions.reason_required') }));
      return;
    }
    setSaving(true);
    try {
      await treatmentPlansApi.setSessionCount(plan.id, { expected_session_count: next, ...(needsReason ? { reason: reason.trim() } : {}) });
      onSaved(await treatmentPlansApi.get(plan.id));
    } catch (err) {
      setFromError(isApiError(err) ? err : new ApiError(500, t('errors.unexpected'), {}));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('treatmentSessions.edit_title')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="expected-sessions-form" isLoading={saving}>{t('common.save')}</Button>
        </>
      }
    >
      <form id="expected-sessions-form" onSubmit={submit} noValidate className="space-y-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        <Input
          type="number"
          dir="ltr"
          inputMode="numeric"
          name="expected_session_count"
          min={1}
          max={50}
          step={1}
          label={t('treatmentSessions.expected')}
          hint={t('treatmentSessions.expected_hint')}
          value={count}
          error={fieldErrors.expected_session_count}
          onChange={(e) => {
            setCount(e.target.value);
            clearField('expected_session_count');
          }}
        />
        {needsReason && (
          <Textarea
            name="reason"
            label={t('treatmentSessions.reason')}
            hint={t('treatmentSessions.reason_hint')}
            value={reason}
            error={fieldErrors.reason}
            maxLength={300}
            onChange={(e) => {
              setReason(e.target.value);
              clearField('reason');
            }}
          />
        )}
      </form>
    </Modal>
  );
}
