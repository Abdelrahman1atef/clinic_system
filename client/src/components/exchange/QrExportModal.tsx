import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Alert, Skeleton, LIGHT_ISLAND, lightIslandClassName } from '../ui';
import { exportPerioQr } from '../../api/exchange';
import { isApiError } from '../../api/client';
import { splitQrPayload } from './qrChunks';

export interface QrExportModalProps {
  perioExamId: string;
  onClose: () => void;
}

/**
 * 021 US14 (clinical_exchange) FR-090: the QR code(s) of a perio exam's anonymised readings. 062 FR-044: the version is chosen by the encoder and a payload that does not fit one
 * code is split into numbered codes ("1 of 3"; format in `qrChunks.ts`), so a full 32-tooth exam exports instead of failing at a fixed version 4.
 */
export const QrExportModal = ({ perioExamId, onClose }: QrExportModalProps) => {
  const { t } = useTranslation();
  const [svgs, setSvgs] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { payload } = await exportPerioQr(perioExamId);
        const qrcodegen = (await import('qrcode-generator')).default;
        const codes = splitQrPayload(payload).map((text) => {
          const qr = qrcodegen(0, 'M');
          qr.addData(text, 'Numeric');
          qr.make();
          return qr.createSvgTag({ scalable: true });
        });
        if (!cancelled) setSvgs(codes);
      } catch (err) {
        if (!cancelled) setError(isApiError(err) ? err.message : t('errors.unexpected'));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [perioExamId, t]);

  return (
    <Modal open onClose={onClose} title={t('exchange.qr.title')} size="sm">
      {error && <Alert variant="error">{error}</Alert>}
      {!error && !svgs && <Skeleton />}
      {!error && svgs && svgs.length > 1 && <p className="mb-ds-3 text-sm text-text-secondary">{t('exchange.qr.hint')}</p>}
      {/* 030: scanners need dark modules on a light ground, whatever the theme. */}
      {!error &&
        svgs?.map((svg, index) => (
          <figure key={index} className="mb-ds-3">
            <div {...LIGHT_ISLAND} className={`${lightIslandClassName} p-ds-3 [&_svg]:h-auto [&_svg]:w-full`} dangerouslySetInnerHTML={{ __html: svg }} />
            {svgs.length > 1 && <figcaption className="mt-ds-1 text-center text-sm">{t('exchange.qr.part', { n: index + 1, total: svgs.length })}</figcaption>}
          </figure>
        ))}
    </Modal>
  );
};

export default QrExportModal;
