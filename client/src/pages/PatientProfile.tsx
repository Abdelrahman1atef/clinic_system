import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Calendar, CalendarX2, Mail, Phone, Tag, User } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as patientsApi from '../api/patients';
import { isApiError } from '../api/client';
import {
  Alert,
  Avatar,
  Badge,
  DetailCard,
  DetailRow,
  EmptyState,
  PageHeader,
  Skeleton,
  Timeline,
  TimelineItem,
  type TimelineMarker,
} from '../components/ui';

const markerFor = (status: string): TimelineMarker => {
  switch (status) {
    case 'completed':
      return 'success';
    case 'scheduled':
    case 'confirmed':
      return 'info';
    case 'cancelled':
    case 'no_show':
      return 'danger';
    default:
      return 'warning';
  }
};

export default function PatientProfile() {
  const { id } = useParams();
  const { t } = useTranslation();
  const [patient, setPatient] = useState<patientsApi.Patient | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    patientsApi
      .get(id)
      .then(setPatient)
      .catch((err: unknown) => setError(isApiError(err) && err.status !== 404 ? err.message : null))
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) {
    return (
      <div className="space-y-ds-4">
        <span className="sr-only">{t('common.loading')}</span>
        <Skeleton variant="block" />
        <Skeleton variant="block" />
      </div>
    );
  }
  if (error) return <Alert variant="error">{error}</Alert>;
  if (!patient) return <EmptyState icon={<User />} title={t('patient_profile.not_found')} />;

  const fullName = `${patient.first_name} ${patient.last_name}`;

  return (
    <div>
      <PageHeader title={fullName} icon={<User />} actions={<Badge variant="primary" size="lg">{patient.patient_number}</Badge>} />

      <div className="grid gap-ds-6 md:grid-cols-3">
        <div className="md:col-span-1">
          <DetailCard>
            <div className="flex flex-col items-center gap-ds-3 text-center md:col-span-2">
              <Avatar name={fullName} size="lg" />
              <p className="text-md text-text-secondary tabular-nums" dir="ltr">
                {patient.patient_number}
              </p>
            </div>
            <DetailRow label={t('add_patient.phone')} icon={<Phone />} value={<span dir="ltr">{patient.phone}</span>} full />
            <DetailRow label={t('add_patient.email')} icon={<Mail />} value={patient.email || t('patient_profile.na')} full />
            <DetailRow
              label={t('add_patient.dob')}
              icon={<Calendar />}
              value={patient.date_of_birth ? new Date(patient.date_of_birth).toLocaleDateString() : t('patient_profile.na')}
              full
            />
            <DetailRow
              label={t('patient_profile.tags')}
              icon={<Tag />}
              full
              value={
                patient.tags?.length ? (
                  <div className="flex flex-wrap gap-ds-1">
                    {patient.tags.map((tag) => (
                      <Badge key={tag}>{tag}</Badge>
                    ))}
                  </div>
                ) : (
                  <span className="text-text-faint">{t('patient_profile.no_tags')}</span>
                )
              }
            />
          </DetailCard>
        </div>

        <div className="md:col-span-2">
          <DetailCard title={t('patient_profile.timeline')}>
            <div className="md:col-span-2">
              <h3 className="mb-ds-4 border-b border-border pb-ds-2 text-md font-semibold text-text">{t('patient_profile.recent_appointments')}</h3>
              {!patient.appointments?.length ? (
                <EmptyState icon={<CalendarX2 />} title={t('patient_profile.no_appointments')} className="py-ds-6" />
              ) : (
                <Timeline>
                  {patient.appointments.map((apt) => (
                    <TimelineItem key={apt.id} marker={markerFor(apt.status)} date={new Date(apt.date).toLocaleDateString()} title={apt.type.replace('_', ' ').toUpperCase()}>
                      <span dir="ltr">
                        {apt.start_time} - {apt.end_time}
                      </span>
                      <Badge className="ms-ds-2" variant={markerFor(apt.status) === 'danger' ? 'danger' : markerFor(apt.status) === 'success' ? 'success' : 'info'}>
                        {apt.status}
                      </Badge>
                    </TimelineItem>
                  ))}
                </Timeline>
              )}
            </div>
          </DetailCard>
        </div>
      </div>
    </div>
  );
}
