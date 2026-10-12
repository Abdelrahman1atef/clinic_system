import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Download } from 'lucide-react';
import { Alert, Button, Checkbox } from '@clinic/ui';

/**
 * The ten recovery codes, shown once: copy, download as a text file, and an "I saved them" box that must be ticked
 * before the caller lets the administrator continue (`onConfirmed`).
 */
export default function RecoveryCodes({ codes, onConfirmed, confirmLabel }: { codes: string[]; onConfirmed: () => void; confirmLabel: string }) {
  const { t } = useTranslation();
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  const text = codes.join('\n');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([text + '\n'], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'recovery-codes.txt';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-ds-4">
      <Alert variant="warning">{t('recovery.warning')}</Alert>
      <ul dir="ltr" className="grid grid-cols-2 gap-ds-2 rounded-md border border-border bg-table-header p-ds-4 font-data text-md tracking-wider" aria-label={t('recovery.title')}>
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-ds-3">
        <Button type="button" variant="secondary" size="sm" onClick={() => void copy()}>
          <Copy className="h-4 w-4" aria-hidden="true" />
          {copied ? t('recovery.copied') : t('recovery.copy')}
        </Button>
        <Button type="button" variant="secondary" size="sm" onClick={download}>
          <Download className="h-4 w-4" aria-hidden="true" />
          {t('recovery.download')}
        </Button>
      </div>
      <Checkbox label={t('recovery.saved')} checked={saved} onChange={(e) => setSaved(e.target.checked)} />
      <Button type="button" className="w-full" disabled={!saved} onClick={onConfirmed}>
        {confirmLabel}
      </Button>
    </div>
  );
}
