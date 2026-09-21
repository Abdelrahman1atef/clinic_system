import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Search, UserPlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import * as patientsApi from '../api/patients';
import { isApiError } from '../api/client';
import { Input } from '../components/ui/Input';
import { Button } from '../components/ui/Button';
import { Alert } from '../components/ui/Alert';

export default function PatientsList() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const [patients, setPatients] = useState<patientsApi.Patient[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchPatients = useCallback(
    async (query = '') => {
      setLoading(true);
      setError(null);
      try {
        const result = query
          ? await patientsApi.search(query, user?.branch_id)
          : await patientsApi.list({ branch_id: user?.branch_id });
        setPatients(result);
      } catch (err) {
        setError(isApiError(err) ? err.message : t('errors.unexpected'));
      } finally {
        setLoading(false);
      }
    },
    [user?.branch_id, t]
  );

  useEffect(() => {
    void fetchPatients();
  }, [fetchPatients]);

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    void fetchPatients(search.trim());
  };

  return (
    <div className="p-6">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold">{t('patients.title')}</h1>
        <Link to="/patients/new" className="bg-blue-600 text-white px-4 py-2 rounded-md hover:bg-blue-700 inline-flex items-center">
          <UserPlus size={18} className="me-2" />
          {t('patients.add_patient')}
        </Link>
      </div>

      <div className="bg-white rounded-lg shadow mb-6 p-4">
        <form onSubmit={handleSearch} className="flex gap-4 items-end" role="search">
          <div className="flex-1 relative">
            <Search className="absolute start-3 top-3.5 text-gray-400 pointer-events-none" size={20} />
            <Input
              type="search"
              name="q"
              aria-label={t('common.search')}
              placeholder={t('patients.search_placeholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="ps-10"
            />
          </div>
          <Button variant="secondary" type="submit">{t('common.search')}</Button>
        </form>
      </div>

      {error && <Alert variant="error" className="mb-6">{error}</Alert>}

      <div className="bg-white rounded-lg shadow overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-gray-500">{t('common.loading')}</div>
        ) : (
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-start text-xs font-medium text-gray-500 uppercase tracking-wider">{t('patients.patient_id')}</th>
                <th className="px-6 py-3 text-start text-xs font-medium text-gray-500 uppercase tracking-wider">{t('patients.name')}</th>
                <th className="px-6 py-3 text-start text-xs font-medium text-gray-500 uppercase tracking-wider">{t('patients.contact')}</th>
                <th className="px-6 py-3 text-start text-xs font-medium text-gray-500 uppercase tracking-wider">{t('patients.last_visit')}</th>
                <th className="px-6 py-3 text-end text-xs font-medium text-gray-500 uppercase tracking-wider">{t('patients.action')}</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {patients.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-8 text-center text-gray-500">{t('patients.no_patients')}</td>
                </tr>
              ) : (
                patients.map((patient) => (
                  <tr key={patient.id} className="hover:bg-gray-50">
                    <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-blue-600">{patient.patient_number}</td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="text-sm font-medium text-gray-900">{patient.first_name} {patient.last_name}</div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                      <div>{patient.phone}</div>
                      <div className="text-xs text-gray-400">{patient.email}</div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                      {patient.last_visit_date ? new Date(patient.last_visit_date).toLocaleDateString() : t('patients.never')}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-end text-sm font-medium">
                      <Link to={`/patients/${patient.id}`} className="text-blue-600 hover:text-blue-900">{t('patients.view_profile')}</Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
