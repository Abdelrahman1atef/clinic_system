import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { useTranslation } from 'react-i18next';
import { Input } from '../components/ui/Input';
import { Button } from '../components/ui/Button';

const API_URL = 'http://localhost:5000/api/v1';

export default function AdminOrg() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const [org, setOrg] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState('');

  useEffect(() => {
    if (user?.organization_id) {
      axios.get(`${API_URL}/organizations/${user.organization_id}`)
        .then(res => setOrg(res.data))
        .catch(err => {
          console.error(err);
          setError(err.response?.data?.message || err.message);
        });
    }
  }, [user]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccess('');
    try {
      const res = await axios.put(`${API_URL}/organizations/${user?.organization_id}`, {
        name: org.name,
        email: org.email,
        phone: org.phone
      });
      setOrg(res.data);
      setSuccess(t('organization.saved'));
    } catch (err: any) {
      setError(err.response?.data?.message || err.message);
    } finally {
      setSaving(false);
    }
  };

  if (error && !org) return <div className="p-6 text-red-500">{error}</div>;
  if (!org) return <div className="p-6">{t('common.loading')}</div>;

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-6">{t('organization.title')}</h1>
      
      <div className="bg-white rounded-lg shadow p-6 max-w-2xl">
        {error && <div className="mb-4 bg-red-50 text-red-700 p-3 rounded">{error}</div>}
        {success && <div className="mb-4 bg-green-50 text-green-700 p-3 rounded">{success}</div>}
        
        <form onSubmit={handleSave} className="space-y-6">
          <Input label={t('organization.name')} value={org.name || ''} onChange={e => setOrg({...org, name: e.target.value})} required />
          <Input type="email" label={t('organization.email')} value={org.email || ''} onChange={e => setOrg({...org, email: e.target.value})} />
          <Input label={t('organization.phone')} value={org.phone || ''} onChange={e => setOrg({...org, phone: e.target.value})} />
          <Button type="submit" isLoading={saving}>{t('common.save')}</Button>
        </form>
      </div>
    </div>
  );
}
