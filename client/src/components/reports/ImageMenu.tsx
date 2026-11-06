import { useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Image as ImageIcon } from 'lucide-react';
import { Button, Popover, useToast } from '../ui';
import { svgToPngBlob, svgToSvgBlob } from '../../utils/svgImage';
import { saveBlob } from '../../utils/download';
import { exportErrorMessage } from '../../utils/exportError';
import * as reportEventsApi from '../../api/report-events';
import type { ReportKind } from '../../api/report-events';

export interface ImageMenuProps {
  /** A container that holds exactly one `<svg>` — the chart or the perio graph (research R28). */
  containerRef: RefObject<HTMLElement | null>;
  kind: ReportKind;
  patientId: string;
  subjectId?: string;
  fileNamePrefix: string;
}

/** T122 (FR-086): the chart/perio-graph *Image* menu — PNG or SVG, no mirroring, no `<foreignObject>`. */
export const ImageMenu = ({ containerRef, kind, patientId, subjectId, fileNamePrefix }: ImageMenuProps) => {
  const { t } = useTranslation();
  const toast = useToast();
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const svgOf = (): SVGSVGElement | null => containerRef.current?.querySelector('svg') ?? null;

  const run = async (format: 'png' | 'svg') => {
    setOpen(false);
    const svg = svgOf();
    if (!svg) return;
    setBusy(true);
    try {
      const box = svg.getBoundingClientRect();
      const width = box.width || svg.viewBox.baseVal.width || 600;
      const height = box.height || svg.viewBox.baseVal.height || 400;
      const blob = format === 'png' ? await svgToPngBlob(svg, { width, height }) : await svgToSvgBlob(svg, { width, height });
      await reportEventsApi.recordReportEvent({ kind, patient_id: patientId, subject_id: subjectId, format }).catch(() => undefined);
      saveBlob(blob, `${fileNamePrefix}.${format}`);
    } catch (err) {
      toast.show({ variant: 'error', message: exportErrorMessage(err, t) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button ref={anchorRef} type="button" variant="secondary" size="sm" disabled={busy} onClick={() => setOpen((v) => !v)}>
        <ImageIcon className="h-4 w-4" aria-hidden="true" />
        {t('reports.menu.image')}
      </Button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchorRef} label={t('reports.menu.image')}>
        <div className="flex min-w-[140px] flex-col gap-ds-1 p-ds-1">
          <Button type="button" variant="ghost" size="sm" onClick={() => void run('png')}>PNG</Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => void run('svg')}>SVG</Button>
        </div>
      </Popover>
    </>
  );
};
