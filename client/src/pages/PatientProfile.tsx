import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Phone, Mail, Calendar, User, Clock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as patientsApi from '../api/patients';
import { isApiError } from '../api/client';
import { Alert } from '../components/ui/Alert';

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

  if (loading) return <div className="p-6">{t('common.loading')}</div>;
  if (error) return <div className="p-6"><Alert variant="error">{error}</Alert></div>;
  if (!patient) return <div className="p-6">{t('patient_profile.not_found')}</div>;

  return (
    <div className="p-6 max-w-6xl mx-auto flex flex-col md:flex-row gap-6">
      {/* Sidebar: Summary Card */}
      <div className="w-full md:w-1/3">
        <div className="bg-white rounded-lg shadow overflow-hidden">
          <div className="bg-blue-600 p-6 text-white text-center">
            <div className="w-24 h-24 bg-white/20 rounded-full flex items-center justify-center mx-auto mb-4">
              <User size={40} />
            </div>
            <h2 className="text-xl font-bold">{patient.first_name} {patient.last_name}</h2>
            <p className="text-blue-100">{patient.patient_number}</p>
          </div>
          <div className="p-6 space-y-4">
            <div className="flex items-center text-gray-600"><Phone size={18} className="me-3" />{patient.phone}</div>
            <div className="flex items-center text-gray-600"><Mail size={18} className="me-3" />{patient.email || t('patient_profile.na')}</div>
            <div className="flex items-center text-gray-600">
              <Calendar size={18} className="me-3" />
              {patient.date_of_birth ? new Date(patient.date_of_birth).toLocaleDateString() : t('patient_profile.na')}
            </div>
            <hr />
            <div>
              <h3 className="text-sm font-medium text-gray-500 uppercase">{t('patient_profile.tags')}</h3>
              <div className="flex flex-wrap gap-2 mt-2">
                {patient.tags?.length ? (
                  patient.tags.map((tag) => (
                    <span key={tag} className="bg-gray-100 text-gray-600 text-xs px-2 py-1 rounded">{tag}</span>
                  ))
                ) : (
                  <span className="text-xs text-gray-400">{t('patient_profile.no_tags')}</span>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content: Timeline */}
      <div className="w-full md:w-2/3">
        <div className="bg-white rounded-lg shadow p-6">
          <h2 className="text-xl font-bold mb-6">{t('patient_profile.timeline')}</h2>
          <div className="space-y-6">
            <h3 className="font-semibold border-b pb-2">{t('patient_profile.recent_appointments')}</h3>
            {!patient.appointments?.length ? (
              <p className="text-gray-500 text-sm">{t('patient_profile.no_appointments')}</p>
            ) : (
              <div className="space-y-4">
                {patient.appointments.map((apt) => (
                  <div key={apt.id} className="flex gap-4 border-s-2 border-blue-500 ps-4">
                    <div className="bg-blue-50 text-blue-700 p-2 rounded flex flex-col items-center justify-center min-w-[80px]">
                      <span className="text-xs font-bold">{new Date(apt.date).toLocaleDateString(undefined, { month: 'short' })}</span>
                      <span className="text-xl font-bold">{new Date(apt.date).getDate()}</span>
                    </div>
                    <div>
                      <h4 className="font-medium">{apt.type.replace('_', ' ').toUpperCase()}</h4>
                      <p className="text-sm text-gray-500 flex items-center mt-1">
                        <Clock size={14} className="me-1" /> {apt.start_time} - {apt.end_time}
                      </p>
                      <p className="text-sm mt-1">
                        <span className="px-2 inline-flex text-xs leading-5 font-semibold rounded-full bg-green-100 text-green-800">{apt.status}</span>
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
