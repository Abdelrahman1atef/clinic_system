import React, { useState } from 'react';
import axios from 'axios';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTranslation } from 'react-i18next';
import { Input } from '../components/ui/Input';
import { Button } from '../components/ui/Button';

const API_URL = 'http://localhost:5000/api/v1';

export default function AddPatient() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [formData, setFormData] = useState({
    first_name: '',
    last_name: '',
    phone: '',
    email: '',
    date_of_birth: '',
    gender: 'male',
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    
    try {
      const response = await axios.post(`${API_URL}/patients`, {
        ...formData,
        branch_id: user?.branch_id,
        date_of_birth: formData.date_of_birth ? new Date(formData.date_of_birth).toISOString() : undefined
      });
      // Handle standardized response object wrapper
      const newPatientId = response.data.data?.id || response.data.id;
      navigate(`/patients/${newPatientId}`);
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to create patient');
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setFormData(prev => ({ ...prev, [e.target.name]: e.target.value }));
  };

  return (
    <div className="p-6 max-w-3xl mx-auto">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold">{t('add_patient.title')}</h1>
        <Button variant="secondary" onClick={() => navigate(-1)}>{t('common.cancel')}</Button>
      </div>

      <div className="bg-white rounded-lg shadow p-6">
        {error && <div className="mb-4 bg-red-50 text-red-700 p-3 rounded">{error}</div>}
        
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Input required label={t('add_patient.first_name')} name="first_name" value={formData.first_name} onChange={handleChange} />
            <Input required label={t('add_patient.last_name')} name="last_name" value={formData.last_name} onChange={handleChange} />
            <Input required type="tel" label={t('add_patient.phone')} name="phone" value={formData.phone} onChange={handleChange} />
            <Input type="email" label={t('add_patient.email')} name="email" value={formData.email} onChange={handleChange} />
            <Input type="date" label={t('add_patient.dob')} name="date_of_birth" value={formData.date_of_birth} onChange={handleChange} />
            
            <div className="w-full">
              <label className="block text-sm font-medium text-gray-700 mb-1">{t('add_patient.gender')}</label>
              <select name="gender" value={formData.gender} onChange={handleChange} className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:ring-blue-500 focus:border-blue-500">
                <option value="male">{t('add_patient.male')}</option>
                <option value="female">{t('add_patient.female')}</option>
              </select>
            </div>
          </div>
          
          <div className="flex justify-end pt-4">
            <Button type="submit" isLoading={loading}>
              {t('add_patient.submit')}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
