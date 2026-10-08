import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import * as segmentsApi from '../../api/segments';
import { isApiError } from '../../api/client';
import { saveBlob } from '../../utils/download';
import { localToday } from '../../utils/date';
import { Button, Checkbox, useToast } from '../ui';
import { countCsvRows, exportFileName, readText } from './exportFile';

/**
 * 024 contracts/ui.md `ExportSegmentButton` (MVP v1.19 §14 rule 11, spec US3): one click downloads the segment's patients
 * as a CSV file (Excel opens it with Arabic intact) and says how many rows it holds; on the segment's page a checkbox
 * keeps only the patients who agreed to marketing. A refusal (more than 50 000 rows) shows the server's reason.
 */

export interface ExportSegmentButtonProps {
  segment: { id: string; name: string };
  /** The segment page shows the *only patients who agreed to marketing* option; a list row exports everyone. */
  withOption?: boolean;
  size?: 'sm' | 'md';
  variant?: 'secondary' | 'ghost';
}

export default function ExportSegmentButton({ segment, withOption = false, size = 'md', variant = 'secondary' }: ExportSegmentButtonProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [marketingOnly, setMarketingOnly] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      const file = await segmentsApi.exportCsv(
        segment.id,
        withOption && marketingOnly ? { marketing_only: true } : {},
        exportFileName(segment.name, localToday())
      );
      saveBlob(file.blob, file.fileName);
      const text = await readText(file.blob);
      toast.show({
        variant: 'success',
        message: text === null ? t('segments.export.done_unknown') : t('segments.export.done', { count: countCsvRows(text) }),
      });
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected'), duration: 8000 });
    } finally {
      setBusy(false);
    }
  };

  const button = (
    <Button
      variant={variant}
      size={size}
      isLoading={busy}
      onClick={() => void run()}
      aria-label={withOption ? undefined : t('segments.export.button_named', { name: segment.name })}
      data-testid={`export-segment-${segment.id}`}
    >
      {!busy && <Download className="h-4 w-4" aria-hidden="true" />}
      {t('segments.export.button')}
    </Button>
  );

  if (!withOption) return button;
  return (
    <div className="flex flex-wrap items-center gap-ds-3">
      {button}
      <Checkbox
        name="marketing_only"
        label={t('segments.export.marketing_only')}
        checked={marketingOnly}
        disabled={busy}
        onChange={(e) => setMarketingOnly(e.target.checked)}
      />
    </div>
  );
}
