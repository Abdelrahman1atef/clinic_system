import { useTranslation } from 'react-i18next';
import type { OpenArrival } from '../../api/appointments';
import { namePair } from '../../utils/names';
import { useFormatTime } from '../../utils/time';
import { Alert, Button, Modal } from '../ui';

/**
 * 067 (MVP v1.66 §8 rule 33): the patient is already checked in today — each open arrival with its ticket, doctor, status, arrival
 * time and who checked the patient in, so the desk can see the earlier check-in before making a second one.
 */
export function SecondArrivalNotice({ arrivals, name }: { arrivals: OpenArrival[]; name?: string }) {
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  return (
    <Alert variant="warning">
      <p className="font-semibold">{name ? t('secondArrival.title_named', { name }) : t('secondArrival.title')}</p>
      <ul className="mt-ds-2 space-y-ds-1" data-testid="second-arrival-list">
        {arrivals.map((arrival) => {
          const parts = [
            arrival.ticket_number !== null ? t('secondArrival.ticket', { number: arrival.ticket_number }) : null,
            namePair(arrival.provider.name, arrival.provider.name_ar, i18n.language).primary,
            t(`appointments.statuses.${arrival.status}`),
            arrival.check_in_time ? t('secondArrival.arrived', { time: fmt(new Date(arrival.check_in_time).toTimeString().slice(0, 5)) }) : null,
            arrival.checked_in_by
              ? t('secondArrival.by', { name: namePair(arrival.checked_in_by.name, arrival.checked_in_by.name_ar, i18n.language).primary })
              : null,
          ].filter((part): part is string => !!part);
          return <li key={arrival.appointment_id}>{parts.join(' · ')}</li>;
        })}
      </ul>
      <p className="mt-ds-2 text-sm">{t('secondArrival.hint')}</p>
    </Alert>
  );
}

export interface SecondArrivalDialogProps {
  arrivals: OpenArrival[];
  name?: string;
  onKeep: () => void;
  onConfirm: () => void;
}

/** The notice in a dialog: *Keep the existing check-in* (the default) or *Check in again*. */
export function SecondArrivalDialog({ arrivals, name, onKeep, onConfirm }: SecondArrivalDialogProps) {
  const { t } = useTranslation();
  return (
    <Modal
      open
      onClose={onKeep}
      title={t('secondArrival.dialog_title')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onConfirm}>{t('secondArrival.check_in_again')}</Button>
          <Button onClick={onKeep}>{t('secondArrival.keep')}</Button>
        </>
      }
    >
      <SecondArrivalNotice arrivals={arrivals} name={name} />
    </Modal>
  );
}
