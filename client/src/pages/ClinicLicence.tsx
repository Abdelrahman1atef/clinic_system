import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, Clock, FileUp, ShieldAlert } from 'lucide-react';

import * as licenceApi from '../api/licence';
import { isApiError } from '../api/client';
import { PageHeader } from '../components/ui';

/**
 * 079 (licence): the one screen the Owner has to be able to act on.
 *
 * Three rules shaped it. It says what is wrong in plain words, in the sentence the server composed, rather than in a code. The thing to do next is
 * visible without hunting: when the period is ending the warning is at the top and the import is the only button on the page. And it never suggests
 * that clinical work or the clinic's own backup are at risk - they are not, in any state, and a screen that implied otherwise would frighten a
 * clinic that is simply late paying.
 *
 * The import sends the file's own text. The server proves it, binds it to this installation and answers the new state, so the screen re-renders from
 * the server's answer rather than from its own reading of the file.
 */
type State = { status: 'loading' } | { status: 'ready'; licence: licenceApi.LicenceStatus } | { status: 'failed' };

export default function ClinicLicence() {
  const { t } = useTranslation();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [importing, setImporting] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    void licenceApi
      .getLicence()
      .then((licence) => live && setState({ status: 'ready', licence }))
      .catch(() => live && setState({ status: 'failed' }));
    return () => {
      live = false;
    };
  }, []);

  /**
   * The server's sentence about this file, when it sent one.
   *
   * `ApiError.details` is `unknown` on purpose - it is whatever the server's envelope carried - so the refusal is read by checking its shape rather
   * than by asserting one. A cast here would have compiled and told the screen to trust a value that might be a number or missing.
   */
  const refusalFrom = (err: unknown): string | null => {
    if (!isApiError(err) || err.details === null || typeof err.details !== 'object') return null;
    const refusal = (err.details as { refusal?: unknown }).refusal;
    return typeof refusal === 'string' && refusal.trim() !== '' ? refusal : null;
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setImporting(true);
    setRefusal(null);
    try {
      const text = await file.text();
      const licence = await licenceApi.importLicence(text);
      setState({ status: 'ready', licence });
    } catch (err) {
      // The refusal is the server's sentence about this file - "the signature does not match its contents" is what tells a clinic to ask us for the
      // file again - so it is shown as it comes. Only a failure with no sentence falls back to the screen's own wording.
      setRefusal(refusalFrom(err) ?? t('licence.import.failed'));
    } finally {
      setImporting(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const copy = async (value: string, which: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(which);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      // A browser that refuses the clipboard still shows the value, which is what a person needs; nothing to report.
    }
  };

  if (state.status === 'loading') return <p className="p-ds-7 text-sm text-text-faint">{t('licence.loading')}</p>;
  if (state.status === 'failed') return <p className="p-ds-7 text-sm text-text-secondary">{t('licence.unavailable')}</p>;

  const licence = state.licence;
  /**
   * The server's sentence with the day count taken out of it.
   *
   * The count has its own line in the clock row, which is where the eye goes for a number; a sentence that repeats it reads like a template that forgot
   * someone had already said it. The server keeps composing the sentence it composes - this decides only what this screen prints.
   */
  const withoutDayCount = (reason: string): string => reason.replace(/\s*\(\d+\s+days?\s+left\)/i, '');

  const ending = licence.state === 'warning';
  const closed = !licence.gates.updates;

  return (
    <div className="space-y-ds-5">
      <PageHeader title={t('licence.title')} />

      {ending && (
        <section className="flex items-start gap-ds-3 rounded-lg border border-warning/40 bg-warning/10 p-ds-5" role="status">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
          <div>
            <p className="text-md font-semibold text-text">{licence.warning === 'final' ? t('licence.warning.final') : t('licence.warning.advance')}</p>
            <p className="mt-1 text-sm text-text-secondary">{withoutDayCount(licence.reason)}</p>
          </div>
        </section>
      )}

      <section className="rounded-lg border border-border bg-surface p-ds-5">
        <div className="flex items-start gap-ds-3">
          {closed ? <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-text-secondary" aria-hidden="true" /> : <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />}
          <div className="min-w-0">
            <p className="text-md font-semibold text-text">{t(`licence.state.${licence.state}`)}</p>
            {!ending && <p className="mt-1 text-sm text-text-secondary">{licence.reason}</p>}
            {licence.state === 'valid' || licence.state === 'warning' ? (
              <p className="mt-ds-2 flex items-center gap-ds-2 text-sm text-text-secondary">
                <Clock className="h-4 w-4" aria-hidden="true" />
                {t('licence.days_left', { count: licence.daysRemaining })}
              </p>
            ) : null}
          </div>
        </div>
        {/* The two things that never close. Said plainly, because a clinic reading this page is deciding whether its work is at risk. */}
        <p className="mt-ds-4 text-sm text-text-secondary">{t('licence.still_works')}</p>
      </section>

      <section className="rounded-lg border border-border bg-surface p-ds-5">
        <h2 className="text-md font-semibold text-text">{t('licence.import.title')}</h2>
        <p className="mt-1 text-sm text-text-secondary">{t('licence.import.help')}</p>
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          aria-label={t('licence.import.choose')}
          onChange={(event) => void onFile(event.target.files?.[0])}
        />
        <button type="button" className="mt-ds-3 inline-flex items-center gap-ds-2 rounded-md bg-primary px-ds-4 py-ds-2 text-sm font-medium text-on-primary disabled:opacity-60" disabled={importing} onClick={() => fileInput.current?.click()}>
          <FileUp className="h-4 w-4" aria-hidden="true" />
          {importing ? t('licence.import.working') : t('licence.import.choose')}
        </button>
        {refusal && (
          <p className="mt-ds-3 text-sm text-danger" role="alert">
            {refusal}
          </p>
        )}
      </section>

      {licence.installation && (
        <section className="rounded-lg border border-border bg-surface p-ds-5">
          <h2 className="text-md font-semibold text-text">{t('licence.installation.title')}</h2>
          <p className="mt-1 text-sm text-text-secondary">{t('licence.installation.help')}</p>
          {(['identifier', 'fingerprint'] as const).map((key) => (
            <div key={key} className="mt-ds-3">
              <p className="text-xs uppercase tracking-wide text-text-faint">{t(`licence.installation.${key}`)}</p>
              <div className="mt-1 flex items-center gap-ds-2">
                <code className="break-all rounded bg-surface-subtle px-ds-2 py-1 text-xs text-text">{licence.installation?.[key]}</code>
                <button type="button" className="text-xs text-primary hover:underline" onClick={() => void copy(licence.installation?.[key] ?? '', key)}>
                  {copied === key ? t('licence.installation.copied') : t('licence.installation.copy')}
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {!licence.vendorKeyPresent && <p className="text-sm text-text-faint">{t('licence.vendor_key_missing')}</p>}
    </div>
  );
}
