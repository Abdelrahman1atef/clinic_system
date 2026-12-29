import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as backupApi from '../api/backups';
import { isApiError } from '../api/client';
import { Alert, Button, Input } from './ui';

/**
 * T092: the local backup service, as the owner sees it.
 *
 * Three rules from the boundary document are visible here rather than only in the service:
 *
 *   - a destination that is set is not a destination that is covered. Coverage is read from the last successful run's own record, and a destination that
 *     no run has written to yet says exactly that;
 *   - access denied is `unreadable`. It is not failure and it is not success: a permission problem proves nothing about whether a backup exists;
 *   - "there is no backup service on this machine" is its own sentence, with the supported next step beside it, and it never claims that an independent
 *     backup exists or that one does not - both are things this screen has no evidence for.
 */
export const BackupServiceCard = ({ local, onRequested }: { local: backupApi.LocalServiceView | null; onRequested: () => void }) => {
  const { t } = useTranslation();
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  const ask = async (what: 'destination' | 'run') => {
    setBusy(what);
    setMessage(null);
    try {
      if (what === 'destination') {
        await backupApi.changeDestination(target.trim());
        setTarget('');
      } else {
        await backupApi.runNow();
      }
      setMessage({ tone: 'ok', text: t('clinic_data.backup_service.requested') });
      // The service applies between runs and this page must not pretend otherwise: the next poll shows what it did.
      onRequested();
    } catch (error) {
      setMessage({ tone: 'bad', text: isApiError(error) ? error.message : t('errors.unexpected') });
    } finally {
      setBusy(null);
    }
  };

  if (local === null) return null;

  if (local.state === 'not-installed') {
    return (
      <Alert variant="warning" className="mt-ds-3">
        <strong>{t('clinic_data.backup_service.not_installed_title')}</strong> {t('clinic_data.backup_service.not_installed_body')}
      </Alert>
    );
  }

  if (local.state === 'not-started') {
    return (
      <Alert variant="info" className="mt-ds-3">
        {t('clinic_data.backup_service.not_started')}
      </Alert>
    );
  }

  if (local.state === 'unreadable' || !local.status) {
    return (
      <Alert variant="warning" className="mt-ds-3">
        {t('clinic_data.backup_service.unreadable')}
      </Alert>
    );
  }

  const status = local.status;
  const inForce = status.settings.path;
  // #749: the setup's own answer, carried out through the status document. A destination on the clinic data's own disk is allowed there only after
  // the operator read what it survives; the screen says the same sentence here, beside the destination and the last successful backup, rather than
  // leaving a clinic to believe it is protected against the disk failing.
  const sameDevice = status.settings.same_device === true;
  const lastSuccess = status.last_success;
  // The last success's own record, never the setting: after a change those are two different facts and only one of them is coverage.
  const covered = lastSuccess && inForce !== null && lastSuccess.target === inForce;
  const lastRequest = status.requests.last;

  return (
    <div className="mt-ds-4 border-t border-border pt-ds-4">
      <dl className="grid gap-ds-2 text-md">
        <div>
          <dt className="text-text-secondary">{t('clinic_data.backup_service.destination')}</dt>
          <dd dir="ltr">{inForce ?? t('clinic_data.backup_service.destination_none')}</dd>
          {/* #1119: a fact about this installation, in the register of the rest of the card and not as an error. The person who set it up this way
              did nothing wrong; the sentence is there so the next person knows why updates are unavailable. */}
          {!inForce && <dd className="text-text-secondary">{t('clinic_data.backup_service.no_destination_blocks_updates')}</dd>}
          {sameDevice && inForce && (
            <dd className="text-text-secondary">{t('clinic_data.backup_service.same_device')}</dd>
          )}
        </div>
        <div>
          <dt className="text-text-secondary">{t('clinic_data.backup_service.coverage')}</dt>
          <dd>
            {lastSuccess
              ? covered
                ? t('clinic_data.backup_service.coverage_line', {
                    scope: t(`clinic_data.backup_service.scope.${lastSuccess.scope}`),
                    target: lastSuccess.target ?? '',
                  })
                : t('clinic_data.backup_service.uncovered_destination', { target: inForce ?? '' })
              : t('clinic_data.backup_service.coverage_none')}
          </dd>
        </div>
        {status.requests.pending > 0 && (
          <div>
            <dt className="text-text-secondary">{t('clinic_data.backup_service.pending')}</dt>
            <dd>{t('clinic_data.backup_service.pending_count', { count: status.requests.pending })}</dd>
          </div>
        )}
        {lastRequest && (
          <div>
            <dt className="text-text-secondary">{t('clinic_data.backup_service.last_request')}</dt>
            <dd>
              {t(`clinic_data.backup_service.request_state.${lastRequest.state}`, { defaultValue: lastRequest.state })}
              {lastRequest.reason ? `: ${t(`clinic_data.backup_service.refusal.${lastRequest.reason}`, { defaultValue: lastRequest.reason })}` : ''}
            </dd>
          </div>
        )}
      </dl>

      <div className="mt-ds-4 flex flex-wrap items-end gap-ds-2">
        <Input
          name="backup_destination"
          dir="ltr"
          label={t('clinic_data.backup_service.change_label')}
          placeholder="D:\\clinic-backup"
          value={target}
          onChange={(event) => setTarget(event.target.value)}
        />
        <Button variant="secondary" disabled={target.trim() === '' || busy !== null} onClick={() => void ask('destination')}>
          {t('clinic_data.backup_service.change')}
        </Button>
        <Button variant="primary" disabled={busy !== null} onClick={() => void ask('run')}>
          {t('clinic_data.backup_service.run_now')}
        </Button>
      </div>
      {message && (
        <Alert variant={message.tone === 'ok' ? 'info' : 'error'} className="mt-ds-3">
          {message.text}
        </Alert>
      )}
    </div>
  );
};
