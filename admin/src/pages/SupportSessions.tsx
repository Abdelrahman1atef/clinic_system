import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LifeBuoy } from 'lucide-react';
import { Alert, PageHeader, Select, Skeleton } from '@clinic/ui';
import * as supportApi from '../api/support';
import type { SupportSession, SupportSessionStatus } from '../api/support';
import { isApiError } from '../api/client';
import SessionsTable from '../components/SessionsTable';

const STATUSES: Array<SupportSessionStatus | ''> = ['', 'pending', 'active', 'declined', 'expired', 'ended'];

/**
 * 028 US8 (contracts/ui.md *Support sessions*, MVP v1.23 section 25 P45-P52): every support session across clinics, newest
 * first, filterable by status - with *Open* for your own active sessions and *End* for yours (platform owners may end any).
 * Sessions are started from a clinic's *Support access* tab. Support and owners see it (`support:read_only`).
 */
export default function SupportSessions() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<SupportSessionStatus | ''>('');
  const [sessions, setSessions] = useState<SupportSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      supportApi
        .list({ status: status || undefined })
        .then((items) => {
          setSessions(items);
          setError(null);
        })
        .catch((err: unknown) => setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }))),
    [status, t]
  );

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div>
      <PageHeader title={t('support.title')} icon={<LifeBuoy />} subtitle={t('support.subtitle')} />
      {error && (
        <Alert variant="error" className="mb-ds-4">
          {error}
        </Alert>
      )}
      <div className="mb-ds-4 max-w-xs">
        <Select
          name="status"
          label={t('support.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value as SupportSessionStatus | '')}
          options={STATUSES.map((value) => ({ value, label: value ? t(`support.statuses.${value}`) : t('support.all') }))}
        />
      </div>
      {sessions === null ? <Skeleton /> : <SessionsTable sessions={sessions} onChanged={load} showClinic />}
    </div>
  );
}
