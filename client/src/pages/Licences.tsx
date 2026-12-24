import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileText } from 'lucide-react';
import { PageHeader } from '../components/ui';

/**
 * 079 (WP-03 T128): the third-party notices a clinic is given, on a page in the app.
 *
 * The file itself is the artifact's, not the app's: `deploy/windows/setup/build-payload.ps1` runs `scripts/third-party-notices.mjs` over the payload
 * and writes the result to `client\dist\licenses\THIRD_PARTY_NOTICES.txt`, which the gateway serves. This page fetches that file and shows it as it
 * is. It reads rather than re-renders, because a page that restated the notices in its own words would be a second copy that can disagree with the
 * one in the installation.
 *
 * In a checkout the same path serves `client/public/licenses/THIRD_PARTY_NOTICES.txt`, which is the dental chart's artwork notices; the complete file
 * is the one the payload build generates, and the page says which file it is reading.
 */
const NOTICES_URL = '/licenses/THIRD_PARTY_NOTICES.txt';

type State = { status: 'loading' } | { status: 'ready'; text: string } | { status: 'missing' };

export default function Licences() {
  const { t } = useTranslation();
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    let live = true;
    void fetch(NOTICES_URL, { headers: { Accept: 'text/plain' } })
      .then((response) => (response.ok ? response.text() : Promise.reject(new Error(String(response.status)))))
      .then((text) => {
        if (live) setState({ status: 'ready', text });
      })
      .catch(() => {
        if (live) setState({ status: 'missing' });
      });
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="space-y-ds-5">
      <PageHeader title={t('licences.title')} />
      <section className="rounded-lg border border-border bg-surface p-ds-5">
        <div className="flex items-start gap-ds-3">
          <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <FileText className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-md text-text-secondary">{t('licences.intro')}</p>
            <a href={NOTICES_URL} download className="mt-ds-2 inline-flex items-center gap-ds-2 text-primary hover:underline">
              {t('licences.download')}
            </a>
          </div>
        </div>
        {state.status === 'loading' && <p className="mt-ds-4 text-sm text-text-faint">{t('licences.loading')}</p>}
        {state.status === 'missing' && <p className="mt-ds-4 text-sm text-text-secondary">{t('licences.missing')}</p>}
        {state.status === 'ready' && (
          <pre className="mt-ds-4 max-h-[60vh] overflow-auto rounded-md border border-border bg-surface-subtle p-ds-4 text-xs leading-relaxed text-text">
            {state.text}
          </pre>
        )}
      </section>
    </div>
  );
}
