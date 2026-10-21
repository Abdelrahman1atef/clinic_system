import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert, Badge, Button, Input, Modal, SegmentedControl, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell,
  TableRow, Textarea, useToast,
} from '@clinic/ui';
import { dateLocale } from '@clinic/ui/date-locale';
import * as lifecycleApi from '../api/lifecycle';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';

const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

/**
 * 034 (MVP v1.30 §25 L19, docs/operations/backup-restore.md): the restore drills — the last successful one, a warning
 * when none passed in the last 90 days, and *Record drill* (platform owner, fresh code) after following the runbook.
 */
export default function RestoreDrillsCard() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const [data, setData] = useState<lifecycleApi.RestoreDrills | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [performedOn, setPerformedOn] = useState(today());
  const [minutes, setMinutes] = useState('60');
  const [result, setResult] = useState<'passed' | 'failed'>('passed');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      lifecycleApi
        .restoreDrills()
        .then((next) => {
          setData(next);
          setError(null);
        })
        .catch((err: unknown) => setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }))),
    [t]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const date = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(dateLocale(i18n.language));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await lifecycleApi.recordDrill({ performed_on: performedOn, duration_minutes: Number(minutes), result, notes: notes.trim() || null });
      toast.show({ variant: 'success', message: t('drills.recorded') });
      setRecording(false);
      setNotes('');
      await load();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <TableCard
      title={t('drills.title')}
      className="mt-ds-5"
      actions={
        can('health:drill') && (
          <Button size="sm" onClick={() => setRecording(true)}>
            {t('drills.record')}
          </Button>
        )
      }
    >
      {error && !recording && <Alert variant="error">{error}</Alert>}
      {data && (
        <div className="px-ds-5 pt-ds-4">
          <Alert variant={data.overdue ? 'warning' : 'success'}>
            {data.last_passed_on ? t('drills.last_passed', { date: date(data.last_passed_on) }) : t('drills.never')}
            {data.overdue ? ` ${t('drills.overdue', { days: data.warning_days })}` : ''}
          </Alert>
        </div>
      )}
      <Table>
        <TableHead>
          <TableRow>
            <TableHeaderCell>{t('drills.performed_on')}</TableHeaderCell>
            <TableHeaderCell>{t('drills.result')}</TableHeaderCell>
            <TableHeaderCell>{t('drills.duration')}</TableHeaderCell>
            <TableHeaderCell>{t('drills.notes')}</TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {!data || data.drills.length === 0 ? (
            <TableEmpty colSpan={4} message={t('drills.none')} />
          ) : (
            data.drills.map((d) => (
              <TableRow key={d.id}>
                <TableCell>{date(d.performed_on)}</TableCell>
                <TableCell>
                  <Badge variant={d.result === 'passed' ? 'success' : 'danger'}>{t(`drills.results.${d.result}`)}</Badge>
                </TableCell>
                <TableCell>{t('drills.minutes', { count: d.duration_minutes })}</TableCell>
                <TableCell>{d.notes ?? '—'}</TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
      <Modal
        open={recording}
        onClose={() => setRecording(false)}
        title={t('drills.record')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" type="button" onClick={() => setRecording(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="drill-form" isLoading={busy} disabled={!performedOn || !(Number(minutes) > 0)}>
              {t('drills.record')}
            </Button>
          </>
        }
      >
        <form id="drill-form" onSubmit={submit} className="space-y-ds-4" noValidate>
          <p className="text-md text-text-secondary">{t('drills.explain')}</p>
          {error && <Alert variant="error">{error}</Alert>}
          <Input type="date" name="performed_on" label={t('drills.performed_on')} max={today()} value={performedOn} onChange={(e) => setPerformedOn(e.target.value)} />
          <Input type="number" name="duration_minutes" min={1} label={t('drills.duration')} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          <SegmentedControl
            name="result"
            label={t('drills.result')}
            value={result}
            onChange={(value) => value && setResult(value)}
            options={[
              { value: 'passed', label: t('drills.results.passed') },
              { value: 'failed', label: t('drills.results.failed') },
            ]}
          />
          <Textarea name="notes" label={t('drills.notes')} rows={3} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </form>
      </Modal>
    </TableCard>
  );
}
