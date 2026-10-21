import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert, Badge, Button, Input, Modal, SegmentedControl, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableHead, TableHeaderCell, TableRow, Textarea, useToast,
} from '@clinic/ui';
import * as tenantsApi from '../../api/tenants';
import type { FeatureRow } from '../../api/tenants';
import * as flagsApi from '../../api/feature-flags';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import ReasonDialog from '../ReasonDialog';
import { dateLocale } from '@clinic/ui/date-locale';

const MAX = 500;
const DAY_MS = 86_400_000;
const dateInput = (date: Date) => date.toISOString().slice(0, 10);

type State = 'on' | 'read_only' | 'off';
const VARIANT: Record<State, 'success' | 'warning' | 'secondary'> = { on: 'success', read_only: 'warning', off: 'secondary' };

const stateOf = (row: FeatureRow): State => (row.entitled ? 'on' : row.read_only ? 'read_only' : 'off');

/**
 * The clinic's modules and what decides each one (contracts/ui.md *Features*, MVP v1.23 §25 P32): the state — on,
 * read-only (a record module the plan leaves out) or off — and a chip per source: plan, override, specialty, global flag.
 * 028 US5: roles holding `features:write` switch a non-essential feature on or off for this clinic until a date (*Override*:
 * a state, an end date and a reason) and remove a live override. No patient data.
 */
export default function FeaturesTab({ tenantId }: { tenantId: string }) {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const canWrite = can('features:write');
  const [rows, setRows] = useState<FeatureRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [overriding, setOverriding] = useState<FeatureRow | null>(null);
  const [removing, setRemoving] = useState<FeatureRow | null>(null);

  const load = useCallback(
    () =>
      tenantsApi
        .features(tenantId)
        .then((data) => {
          setRows(data);
          setError(null);
        })
        .catch((err: unknown) => setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }))),
    [tenantId, t]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const until = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(dateLocale(i18n.language)) : '');

  if (error) return <Alert variant="error">{error}</Alert>;
  if (!rows) return <Skeleton variant="block" className="h-64" />;

  return (
    <>
      <TableCard title={t('features.title')}>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('features.module')}</TableHeaderCell>
              <TableHeaderCell>{t('features.kind')}</TableHeaderCell>
              <TableHeaderCell>{t('features.state')}</TableHeaderCell>
              <TableHeaderCell>{t('features.sources')}</TableHeaderCell>
              {canWrite && <TableHeaderCell align="end">{t('plans.actions')}</TableHeaderCell>}
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => {
              const state = stateOf(row);
              const s = row.sources;
              return (
                <TableRow key={row.key} data-testid={`feature-${row.key}`}>
                  <TableCell>
                    <div>{t(`modules.${row.key}.name`, { defaultValue: row.key })}</div>
                    <span dir="ltr" className="text-sm text-text-secondary">{row.key}</span>
                  </TableCell>
                  <TableCell>{t(`features.kinds.${row.kind}`)}</TableCell>
                  <TableCell>
                    <Badge variant={VARIANT[state]}>{t(`features.states.${state}`)}</Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-ds-2">
                      {s.essential && <Badge variant="info">{t('features.source.essential')}</Badge>}
                      {!s.essential && <Badge variant={s.plan ? 'success' : 'secondary'}>{t(s.plan ? 'features.source.plan_in' : 'features.source.plan_out')}</Badge>}
                      {s.override && (
                        <Badge variant={s.override === 'on' ? 'success' : 'danger'}>
                          {t(s.override === 'on' ? 'features.source.override_on' : 'features.source.override_off', { date: until(s.override_ends_at) })}
                        </Badge>
                      )}
                      {!s.essential && !s.specialty && <Badge variant="warning">{t('features.source.specialty_missing')}</Badge>}
                      {s.flag === false && <Badge variant="danger">{t('features.source.flag_off')}</Badge>}
                    </div>
                  </TableCell>
                  {canWrite && (
                    <TableCell align="end">
                      {!s.essential && (
                        <TableActions>
                          <Button size="sm" variant="secondary" onClick={() => setOverriding(row)}>
                            {t('features.override.action')}
                          </Button>
                          {s.override && (
                            <Button size="sm" variant="secondary" onClick={() => setRemoving(row)}>
                              {t('features.override.remove')}
                            </Button>
                          )}
                        </TableActions>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableCard>
      <OverrideDialog
        tenantId={tenantId}
        row={overriding}
        onClose={() => setOverriding(null)}
        onSaved={() => {
          setOverriding(null);
          void load();
        }}
      />
      <ReasonDialog
        open={removing !== null}
        title={t('features.override.remove_title', { feature: removing ? t(`modules.${removing.key}.name`, { defaultValue: removing.key }) : '' })}
        explain={t('features.override.remove_explain')}
        confirmLabel={t('features.override.remove')}
        onClose={() => setRemoving(null)}
        onConfirm={async (reason) => {
          if (!removing) return;
          await flagsApi.removeFeatureOverride(tenantId, removing.key, reason);
          await load();
        }}
      />
    </>
  );
}

/**
 * *Override* (P44): on or off for this clinic only, until an end date (tomorrow to two years ahead — the API checks it too),
 * with a reason. A live override beats the global switch while it lasts. The authenticator code, when asked, opens over it.
 */
function OverrideDialog({ tenantId, row, onClose, onSaved }: { tenantId: string; row: FeatureRow | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [state, setState] = useState<'on' | 'off'>('on');
  const [endsAt, setEndsAt] = useState(dateInput(new Date(Date.now() + 30 * DAY_MS)));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!row) return;
    setState(row.entitled ? 'off' : 'on');
    setEndsAt(dateInput(new Date(Date.now() + 30 * DAY_MS)));
    setReason('');
    setError(null);
  }, [row]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!row) return;
    if (reason.trim().length < 3) return setError(t('planLimits.reason_short'));
    if (!endsAt) return setError(t('planLimits.end_required'));
    setBusy(true);
    setError(null);
    try {
      await flagsApi.setFeatureOverride(tenantId, row.key, { enabled: state === 'on', reason: reason.trim(), ends_at: new Date(`${endsAt}T23:59:59`).toISOString() });
      toast.show({ variant: 'success', message: t('features.override.saved') });
      onSaved();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={row !== null}
      onClose={onClose}
      title={t('features.override.title', { feature: row ? t(`modules.${row.key}.name`, { defaultValue: row.key }) : '' })}
      size="sm"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="feature-override-form" isLoading={busy}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="feature-override-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        <p className="text-md text-text-secondary">{t('features.override.explain')}</p>
        {error && <Alert variant="error">{error}</Alert>}
        <SegmentedControl
          name="state"
          label={t('features.override.state')}
          value={state}
          onChange={(v) => v && setState(v)}
          options={[
            { value: 'on', label: t('features.override.on') },
            { value: 'off', label: t('features.override.off') },
          ]}
        />
        <Input
          name="ends_at"
          type="date"
          label={t('planLimits.ends_at')}
          min={dateInput(new Date(Date.now() + DAY_MS))}
          max={dateInput(new Date(Date.now() + 730 * DAY_MS))}
          value={endsAt}
          onChange={(e) => setEndsAt(e.target.value)}
        />
        <Textarea name="reason" rows={3} maxLength={MAX} label={t('reason.label')} hint={t('reason.hint', { max: MAX })} value={reason} onChange={(e) => setReason(e.target.value)} />
      </form>
    </Modal>
  );
}
