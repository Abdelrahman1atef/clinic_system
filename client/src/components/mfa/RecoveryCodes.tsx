import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Download } from 'lucide-react';
import { Alert, Button, Checkbox } from '../ui';
import { saveBlob } from '../../utils/download';

/**
 * The ten recovery codes, shown once: copy, download as a text file, and an "I saved them" box that must be ticked
 * before the caller lets the user continue (`onConfirmed`).
 */
export default function RecoveryCodes({ codes, onConfirmed, confirmLabel }: { codes: string[]; onConfirmed: () => void; confirmLabel: string }) {
  const { t } = useTranslation();
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  // #1188: the download is the one thing on this screen that can fail without a trace - `saveBlob` throws, and a click handler with no `try`
  // turns that into a button that does nothing while the person is told they must save the codes before they can continue.
  const [downloadFailed, setDownloadFailed] = useState(false);

  const text = codes.join('\n');

  const download = () => {
    try {
      saveBlob(new Blob([`${text}\n`], { type: 'text/plain' }), 'recovery-codes.txt');
      setDownloadFailed(false);
    } catch {
      setDownloadFailed(true);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-ds-4">
      <Alert variant="warning">{t('mfa.recovery_warning')}</Alert>
      <ul dir="ltr" className="grid grid-cols-2 gap-ds-2 rounded-md border border-border bg-table-header p-ds-4 font-data text-md tracking-wider" aria-label={t('mfa.recovery_title')}>
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-ds-3">
        <Button type="button" variant="secondary" size="sm" onClick={() => void copy()}>
          <Copy className="h-4 w-4" aria-hidden="true" />
          {copied ? t('mfa.copied') : t('mfa.copy')}
        </Button>
        <Button type="button" variant="secondary" size="sm" onClick={download}>
          <Download className="h-4 w-4" aria-hidden="true" />
          {t('mfa.download')}
        </Button>
      </div>
      {downloadFailed && <Alert variant="error">{t('mfa.download_failed')}</Alert>}
      <Checkbox label={t('mfa.recovery_saved')} checked={saved} onChange={(e) => setSaved(e.target.checked)} />
      <Button type="button" className="w-full" disabled={!saved} onClick={onConfirmed}>
        {confirmLabel}
      </Button>
    </div>
  );
}
