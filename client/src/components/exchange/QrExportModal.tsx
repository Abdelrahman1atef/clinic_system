import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Alert, Skeleton, LIGHT_ISLAND, lightIslandClassName } from '../ui';
import { exportPerioQr } from '../../api/exchange';
import { isApiError } from '../../api/client';

export interface QrExportModalProps {
  perioExamId: string;
  onClose: () => void;
}

/** 021 US14 (clinical_exchange) FR-090: a QR code of a perio exam's anonymised readings. */
export const QrExportModal = ({ perioExamId, onClose }: QrExportModalProps) => {
  const { t } = useTranslation();
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { payload } = await exportPerioQr(perioExamId);
        const qrcodegen = (await import('qrcode-generator')).default;
        const qr = qrcodegen(4, 'M');
        qr.addData(payload);
        qr.make();
        if (!cancelled) setSvg(qr.createSvgTag());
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
      {!error && !svg && <Skeleton />}
      {/* 030: scanners need dark modules on a light ground, whatever the theme. */}
      {!error && svg && <div {...LIGHT_ISLAND} className={`${lightIslandClassName} p-ds-3`} dangerouslySetInnerHTML={{ __html: svg }} />}
    </Modal>
  );
};

export default QrExportModal;
