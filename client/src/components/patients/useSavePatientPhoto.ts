import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import * as patientsApi from '../../api/patients';
import { isApiError } from '../../api/client';
import { useToast } from '../ui';

/**
 * 021 US18 (FR-115): saves the photo chosen in the patient form once the patient exists (Patients Update). A refused
 * photo never undoes the saved patient — the user is told and can choose another one on the edit page.
 */
export function useSavePatientPhoto() {
  const { t } = useTranslation();
  const toast = useToast();
  return useCallback(
    async (patientId: string, photo: File | null) => {
      if (!photo) return;
      try {
        await patientsApi.uploadPhoto(patientId, photo);
      } catch (err) {
        toast.show({ variant: 'error', message: t('previsit.photo.failed', { reason: isApiError(err) ? err.message : t('errors.unexpected') }) });
      }
    },
    [t, toast]
  );
}
