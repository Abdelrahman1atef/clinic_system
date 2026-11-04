import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Modal, Textarea } from '../ui';
import type { InvoiceEInvoice } from '../../api/einvoicing';

/**
 * 063 (spec FR-018, FR-020): what the invoice page says about a document that is waiting (it will be sent on its own; the desk keeps working) or was refused
 * by ZATCA (the reason, and *Credit and reissue* - an issued invoice is never cancelled, it is credited and made again).
 */
interface Props {
  einvoice: InvoiceEInvoice | null | undefined;
  /** Invoices Update and Invoices Create together. */
  canReissue: boolean;
  busy: boolean;
  onReissue: (reason: string) => void;
}

export default function EInvoiceBanner({ einvoice, canReissue, busy, onReissue }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!einvoice) return null;
  const rejected = einvoice.documents.filter((d) => d.status === 'rejected' && d.kind === 'invoice');
  const pending = einvoice.documents.filter((d) => d.status === 'pending');
  if (rejected.length === 0 && pending.length === 0) return null;
  return (
    <div className="mb-ds-4 flex flex-col gap-ds-3">
      {rejected.length > 0 && (
        <Alert variant="error">
          <p>{t('einvoicing.banner.rejected')}</p>
          {rejected[0].zatca_message && <p className="mt-ds-1 text-sm" dir="auto">{rejected[0].zatca_message}</p>}
          {canReissue && (
            <Button className="mt-ds-3" size="sm" variant="secondary" isLoading={busy} onClick={() => setOpen(true)}>
              {t('einvoicing.banner.reissue')}
            </Button>
          )}
        </Alert>
      )}
      {pending.length > 0 && <Alert variant="info">{t('einvoicing.banner.pending')}</Alert>}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('einvoicing.banner.reissue')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              disabled={reason.trim().length < 3}
              onClick={() => {
                setOpen(false);
                onReissue(reason.trim());
                setReason('');
              }}
            >
              {t('common.confirm')}
            </Button>
          </>
        }
      >
        <p className="mb-ds-3 text-md text-text-secondary">{t('einvoicing.banner.reissue_help')}</p>
        <Textarea name="reissue_reason" label={t('einvoicing.reason')} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Modal>
    </div>
  );
}
