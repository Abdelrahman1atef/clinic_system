import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as providersApi from '../../api/providers';
import { Alert, Button, Modal, Select } from '../ui';

export interface ExaminerDialogProps {
  open: boolean;
  busy: boolean;
  error?: string | null;
  onClose: () => void;
  onStart: (examinerId: string) => void;
}

/** A user who is not a provider (owner, admin) names the examiner when starting a periodontal exam (spec P1). */
export function ExaminerDialog({ open, busy, error, onClose, onStart }: ExaminerDialogProps) {
  const { t, i18n } = useTranslation();
  const [providers, setProviders] = useState<providersApi.Provider[]>([]);
  const [examinerId, setExaminerId] = useState('');

  useEffect(() => {
    if (!open) return;
    providersApi
      .list()
      .then((rows) => {
        setProviders(rows);
        setExaminerId((current) => current || rows[0]?.id || '');
      })
      .catch(() => setProviders([]));
  }, [open]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('perio.section.new')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button isLoading={busy} disabled={!examinerId} onClick={() => onStart(examinerId)}>{t('perio.exam.start')}</Button>
        </>
      }
    >
      <div className="space-y-ds-4">
        <p className="text-md text-text-secondary">{t('perio.exam.examiner_hint')}</p>
        {error && <Alert variant="error">{error}</Alert>}
        <Select
          name="perio_examiner"
          label={t('perio.exam.examiner')}
          value={examinerId}
          onChange={(e) => setExaminerId(e.target.value)}
          options={providers.map((p) => ({ value: p.id, label: providersApi.providerName(p, i18n.language) }))}
        />
      </div>
    </Modal>
  );
}

export default ExaminerDialog;
