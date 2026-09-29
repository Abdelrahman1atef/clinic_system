import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import * as documentsApi from '../../api/documents';
import { isApiError } from '../../api/client';
import { useToast } from '../ui';

/** 015 R16 — archive at once and offer *Undo* in a toast; *Restore* is the same call from an archived row. */
export function useArchiveWithUndo(onChanged: (doc: documentsApi.DocumentDto) => void) {
  const { t } = useTranslation();
  const toast = useToast();

  const fail = useCallback(
    (err: unknown) => toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') }),
    [toast, t]
  );

  const restore = useCallback(
    async (doc: documentsApi.DocumentDto, announce = true) => {
      try {
        const restored = await documentsApi.restore(doc.id);
        onChanged(restored);
        if (announce) toast.show({ variant: 'success', message: t('documents.toast.restored') });
      } catch (err) {
        fail(err);
      }
    },
    [onChanged, toast, t, fail]
  );

  const archive = useCallback(
    async (doc: documentsApi.DocumentDto) => {
      try {
        const archived = await documentsApi.archive(doc.id);
        onChanged(archived);
        toast.show({
          variant: 'success',
          message: t('documents.archived_toast', { name: doc.title || doc.file_name }),
          duration: 10000,
          action: { label: t('documents.undo'), onClick: () => void restore(doc, false) },
        });
      } catch (err) {
        fail(err);
      }
    },
    [onChanged, toast, t, fail, restore]
  );

  return { archive, restore };
}
