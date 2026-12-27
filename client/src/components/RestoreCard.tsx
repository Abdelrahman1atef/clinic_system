import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as backupApi from '../api/backups';
import { isApiError } from '../api/client';
import { Alert, Button, Input } from './ui';
import { dateLocale } from '../utils/date';

/**
 * T092 (#600): restoring the clinic from one of its own backups, from inside the product.
 *
 * Four rules are visible here rather than only in the service, and each one exists because of a way this screen could mislead someone:
 *
 *   - **the key media comes first.** Backups are encrypted to a key that lives off the machine, so a restore is impossible without it. The blocker is
 *     shown before the list, not as a refusal after the button;
 *   - **"no local service" is not "no backups".** On a hosted installation the restore is an operator procedure and this card says so in its own words,
 *     because an empty list reads as "nothing to restore", which is a different and more dangerous statement;
 *   - **the facts come before the decision, and the server holds the proof.** The confirmation shows the point in time, what the backup covered and
 *     that everything since then is gone; the token that comes back with it is the server's record that this preview was seen;
 *   - **the disk cost is stated plainly.** The clinic's current data is kept as a full copy until an operator removes it - no timer, no automatic
 *     cleanup - and the card says that rather than leaving it to be discovered.
 */
export const RestoreCard = ({
  options,
  view,
  onChanged,
}: {
  options: backupApi.RestoreOptions | null;
  view: backupApi.RestoreView | null | undefined;
  onChanged: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const [preview, setPreview] = useState<backupApi.RestorePreview | null>(null);
  const [reason, setReason] = useState('');
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  const when = (iso: string): string => new Date(iso).toLocaleString(dateLocale(i18n.language), { dateStyle: 'medium', timeStyle: 'short' });

  // The phrase is checked here as well as on the server: the card knows the word it asked for, so a typo should not spend the confirmation - the
  // server consumes the token on a refusal, and a person who mistyped would have to read the facts again. Same comparison as the server's, so the
  // two cannot disagree about what was typed.
  const phraseAccepted = preview !== null && phrase.trim().toUpperCase() === preview.confirmation.phrase.toUpperCase();

  const choose = async (artifact: string) => {
    setBusy(artifact);
    setMessage(null);
    setPhrase('');
    try {
      setPreview(await backupApi.previewRestore(artifact));
    } catch (error) {
      setMessage({ tone: 'bad', text: isApiError(error) ? error.message : t('errors.unexpected') });
    } finally {
      setBusy(null);
    }
  };

  const start = async () => {
    if (!preview) return;
    setBusy('start');
    setMessage(null);
    try {
      await backupApi.startRestore({ artifact: preview.backup.artifact, token: preview.confirmation.token, phrase, reason });
      setMessage({ tone: 'ok', text: t('clinic_data.restore.requested') });
      setPreview(null);
      setReason('');
      setPhrase('');
      onChanged();
    } catch (error) {
      // A refused confirmation is not a retry: the token is spent, so the person goes back to the facts.
      setMessage({ tone: 'bad', text: isApiError(error) ? error.message : t('errors.unexpected') });
      setPreview(null);
      onChanged();
    } finally {
      setBusy(null);
    }
  };

  if (options === null) return null;

  if (options.service === 'not-installed') {
    return (
      <Alert variant="warning">
        <strong>{t('clinic_data.restore.not_installed_title')}</strong> {t('clinic_data.restore.not_installed_body')}
      </Alert>
    );
  }

  if (options.service === 'not-published') return <Alert variant="info">{t('clinic_data.restore.not_published')}</Alert>;
  if (options.service === 'unreadable') return <Alert variant="warning">{t('clinic_data.restore.unreadable')}</Alert>;

  const blocked = options.blockers.length > 0;

  // A pre-restore backup that never came back is not the same fact as one that failed: the process died while it ran, so there is no reason line and
  // nothing to retry from here. `running` is what the journal holds in that case, and showing it as a failure would claim a reason nobody recorded.
  const freshBackupLine = (() => {
    const backup = view?.pre_restore_backup;
    if (!backup || backup.outcome === 'success') return '';
    if (backup.outcome === 'running') return ` ${t('clinic_data.restore.fresh_backup_unfinished')}`;
    return ` ${t('clinic_data.restore.fresh_backup_failed', { reason: backup.reason ?? backup.outcome })}`;
  })();

  return (
    <div className="flex flex-col gap-ds-3">
      <p className="text-md text-text-secondary">{t('clinic_data.restore.intro')}</p>

      {/* The two facts a person must not learn too late. */}
      <Alert variant={options.blockers.includes('key-absent') ? 'warning' : 'info'}>
        {options.blockers.includes('key-absent') ? t('clinic_data.restore.key_required') : t('clinic_data.restore.disk_cost')}
      </Alert>

      {blocked && (
        <ul className="list-disc ps-ds-4 text-md">
          {options.blockers.map((blocker) => (
            <li key={blocker}>{t(`clinic_data.restore.blocker.${blocker}`, { defaultValue: blocker })}</li>
          ))}
        </ul>
      )}

      {view?.in_progress && (
        <Alert variant="info">
          {t('clinic_data.restore.in_progress', { phase: t(`clinic_data.restore.phase.${view.phase}`, { defaultValue: view.phase }) })}
        </Alert>
      )}

      {view && !view.in_progress && view.outcome && (
        <Alert variant={view.outcome === 'completed' ? 'info' : 'error'}>
          {/* A rollback puts the database back; after #905 it does not put the documents back. "The clinic was put back as it was" is false in exactly
              the case this outcome exists for, so a mixed state gets its own sentence and names the folder the clinic's own documents are in. */}
          <strong>
            {view.outcome === 'rolled-back' && view.documents_left_aside
              ? // The key is written out, not built from `view.outcome`: a literal is a key the locale check can see, and a built one is how this
                // sentence sat one level above where the card read it and put the bare code `rolled-back` on the screen (#905).
                t('clinic_data.restore.outcome.rolled-back_documents_aside')
              : t(`clinic_data.restore.outcome.${view.outcome}`, { defaultValue: view.outcome })}
          </strong>{' '}
          {t('clinic_data.restore.record_line', { when: when(view.point_in_time), operator: view.operator })}
          {view.aside_database ? ` ${t('clinic_data.restore.kept_as', { database: view.aside_database })}` : ''}
          {/* The record's own next step already names the folder in most cases; the line is for when it does not, so the screen says it exactly once. */}
          {view.documents_left_aside && !(view.next_step ?? '').includes(view.documents_left_aside)
            ? ` ${t('clinic_data.restore.documents_left_aside', { path: view.documents_left_aside })}`
            : ''}
          {view.documents_since_backup !== null ? ` ${t('clinic_data.restore.documents_kept', { count: view.documents_since_backup })}` : ''}
          {freshBackupLine}
          {view.next_step ? ` ${view.next_step}` : ''}
        </Alert>
      )}

      {options.backups.length === 0 ? (
        <Alert variant="warning">{t('clinic_data.restore.no_backups')}</Alert>
      ) : (
        <ul className="flex flex-col gap-ds-2">
          {options.backups.map((backup) => (
            <li key={backup.artifact} className="flex flex-wrap items-center justify-between gap-ds-2 border-t border-border pt-ds-2">
              <span className="text-md">
                {when(backup.taken_at)} · {t(`clinic_data.restore.scope.${backup.scope}`, { defaultValue: backup.scope })}
                {backup.documents !== null ? ` · ${t('clinic_data.restore.documents', { count: backup.documents })}` : ''}
                {!backup.manifest ? ` · ${t('clinic_data.restore.no_manifest')}` : ''}
              </span>
              <Button
                variant="secondary"
                disabled={busy !== null || blocked || !backup.manifest || view?.in_progress === true}
                onClick={() => void choose(backup.artifact)}
              >
                {t('clinic_data.restore.choose')}
              </Button>
            </li>
          ))}
        </ul>
      )}

      {preview && (
        <div className="rounded-ds-2 border border-danger/40 p-ds-3">
          <h4 className="text-md font-semibold">{t('clinic_data.restore.confirm_title', { when: when(preview.backup.taken_at) })}</h4>
          <p className="mt-ds-2 text-md">{t('clinic_data.restore.confirm_body', { when: when(preview.backup.taken_at) })}</p>
          <p className="mt-ds-2 text-md">{t('clinic_data.restore.fresh_backup')}</p>
          <p className="mt-ds-2 text-md text-text-secondary">{t('clinic_data.restore.disk_cost')}</p>
          <div className="mt-ds-3 flex flex-wrap items-end gap-ds-2">
            <Input
              name="restore_reason"
              label={t('clinic_data.restore.reason_label')}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <Input
              name="restore_phrase"
              dir="ltr"
              label={t('clinic_data.restore.phrase_label', { phrase: preview.confirmation.phrase })}
              value={phrase}
              onChange={(event) => setPhrase(event.target.value)}
            />
            <Button variant="primary" disabled={busy !== null || !phraseAccepted} onClick={() => void start()}>
              {t('clinic_data.restore.start')}
            </Button>
            <Button variant="secondary" disabled={busy !== null} onClick={() => setPreview(null)}>
              {t('clinic_data.restore.cancel')}
            </Button>
          </div>
        </div>
      )}

      {message && (
        <Alert variant={message.tone === 'ok' ? 'info' : 'error'}>
          {message.text}
        </Alert>
      )}
    </div>
  );
};
