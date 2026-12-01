import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil } from 'lucide-react';
import {
  Alert, Badge, Button, Input, Modal, PageHeader, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, Textarea, Toggle, useToast,
} from '@clinic/ui';
import * as flagsApi from '../api/feature-flags';
import type { FeatureFlag } from '../api/feature-flags';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { dateLocale } from '@clinic/ui/date-locale';

const MAX = 500;

/** The value a `datetime-local` input shows for an ISO instant (the browser's own time zone). */
const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

type State = 'on' | 'off' | 'scheduled';
const stateOf = (flag: FeatureFlag): State => (!flag.default_enabled ? 'off' : flag.starts_at && new Date(flag.starts_at) > new Date() ? 'scheduled' : 'on');
const VARIANT: Record<State, 'success' | 'danger' | 'warning'> = { on: 'success', off: 'danger', scheduled: 'warning' };

/**
 * 028 US5 (contracts/ui.md *Feature flags*, MVP v1.23 §25 P44): every global switch — on, off or scheduled to start — with the
 * number of clinics that carry their own override. Everyone who reads plans sees it; owners (`features:write`) change one with
 * a reason and a fresh authenticator code (the API asks). The per-clinic switch lives on the clinic's *Features* tab.
 */
export default function FeatureFlags() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const canWrite = can('features:write');
  const [flags, setFlags] = useState<FeatureFlag[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<FeatureFlag | null>(null);

  const load = useCallback(async () => {
    try {
      setFlags(await flagsApi.list());
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const date = (iso: string) => new Date(iso).toLocaleString(dateLocale(i18n.language), { dateStyle: 'medium', timeStyle: 'short' });
  const number = new Intl.NumberFormat(i18n.language);

  return (
    <>
      <PageHeader title={t('featureFlags.title')} subtitle={t('featureFlags.subtitle')} />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      {!flags && !error && <Skeleton variant="block" className="h-64" />}
      {flags && (
        <TableCard title={t('featureFlags.table_title')}>
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('featureFlags.key')}</TableHeaderCell>
                <TableHeaderCell>{t('featureFlags.description')}</TableHeaderCell>
                <TableHeaderCell>{t('featureFlags.state')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('featureFlags.overrides')}</TableHeaderCell>
                {canWrite && <TableHeaderCell align="end">{t('plans.actions')}</TableHeaderCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {flags.length === 0 && <TableEmpty colSpan={canWrite ? 5 : 4} message={t('featureFlags.empty')} />}
              {flags.map((flag) => {
                const state = stateOf(flag);
                return (
                  <TableRow openOnClick key={flag.key} data-testid={`flag-${flag.key}`}>
                    <TableCell>
                      <div>{t(`modules.${flag.key}.name`, { defaultValue: flag.key })}</div>
                      <span dir="ltr" className="text-sm text-text-secondary">{flag.key}</span>
                    </TableCell>
                    <TableCell className="text-sm text-text-secondary">{i18n.language === 'ar' ? flag.description_ar || flag.description : flag.description}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-ds-2">
                        <Badge variant={VARIANT[state]}>{t(`featureFlags.states.${state}`)}</Badge>
                        {flag.starts_at && state === 'scheduled' && <span className="text-sm text-text-secondary">{t('featureFlags.starts', { date: date(flag.starts_at) })}</span>}
                      </div>
                    </TableCell>
                    <TableCell align="end">{number.format(flag.overrides)}</TableCell>
                    {canWrite && (
                      <TableCell align="end">
                        <TableActions>
                          <Button data-row-details size="sm" variant="secondary" onClick={() => setEditing(flag)}>
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                            {t('featureFlags.change')}
                          </Button>
                        </TableActions>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableCard>
      )}
      <FlagDialog
        flag={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          void load();
        }}
      />
    </>
  );
}

/** *Change*: the global state, an optional start (a future time keeps it off until then) and a reason. */
function FlagDialog({ flag, onClose, onSaved }: { flag: FeatureFlag | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [enabled, setEnabled] = useState(true);
  const [startsAt, setStartsAt] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!flag) return;
    setEnabled(flag.default_enabled);
    setStartsAt(toLocalInput(flag.starts_at));
    setReason('');
    setError(null);
  }, [flag]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!flag) return;
    if (!reason.trim()) return setError(t('reason.required'));
    setBusy(true);
    setError(null);
    try {
      await flagsApi.setFlag(flag.key, { default_enabled: enabled, starts_at: startsAt ? new Date(startsAt).toISOString() : null, reason: reason.trim() });
      toast.show({ variant: 'success', message: t('featureFlags.saved') });
      onSaved();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={flag !== null}
      onClose={onClose}
      title={t('featureFlags.change_title', { feature: flag ? t(`modules.${flag.key}.name`, { defaultValue: flag.key }) : '' })}
      size="sm"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="feature-flag-form" isLoading={busy}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="feature-flag-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        <p className="text-md text-text-secondary">{t('featureFlags.change_explain')}</p>
        {error && <Alert variant="error">{error}</Alert>}
        <Toggle name="default_enabled" label={t('featureFlags.enabled_for_everyone')} checked={enabled} onChange={setEnabled} />
        <Input name="starts_at" type="datetime-local" label={t('featureFlags.starts_at')} hint={t('featureFlags.starts_at_hint')} value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
        <Textarea name="reason" rows={3} maxLength={MAX} label={t('reason.label')} hint={t('reason.hint', { max: MAX })} value={reason} onChange={(e) => setReason(e.target.value)} />
      </form>
    </Modal>
  );
}
