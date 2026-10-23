import { useTranslation } from 'react-i18next';
import type { TodayCard } from '../../api/appointments';
import { Card, DetailRow } from '../ui';
import { ImageAvatar } from '../ImageAvatar';

export interface DoctorCardProps {
  provider: TodayCard['provider'];
  /** The appointment's room; the doctor's default room stands in when the appointment has none. */
  room?: { id: string; name: string } | null;
}

/** 021 US18 (FR-113; MVP v1.16 §8 rule 19): the treating doctor — photo (initials when none), name, specialty and room. */
export function DoctorCard({ provider, room }: DoctorCardProps) {
  const { t, i18n } = useTranslation();
  const name = i18n.language.startsWith('ar') && provider.name_ar ? provider.name_ar : provider.name;
  const where = room ?? provider.default_room ?? null;
  const none = <span className="text-text-faint">—</span>;
  const title = t('previsit.doctor_card');

  return (
    <Card title={title} aria-label={title} className="min-w-0">
      <div className="mb-ds-4 flex items-center gap-ds-3">
        <ImageAvatar size="lg" name={name} src={provider.photo_url} />
        <p className="min-w-0 truncate text-lg font-semibold text-text">{name}</p>
      </div>
      <dl className="grid grid-cols-1 gap-ds-3 sm:grid-cols-2">
        <DetailRow label={t('previsit.specialty')} value={provider.specialty || none} />
        <DetailRow label={t('previsit.room')} value={where ? where.name : none} />
      </dl>
    </Card>
  );
}

export default DoctorCard;
