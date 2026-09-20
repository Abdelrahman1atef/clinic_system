import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { Input } from '../components/ui/Input';
import { Button } from '../components/ui/Button';

const API_URL = 'http://localhost:5000/api/v1';

export default function AdminUsers() {
  const [users, setUsers] = useState<any[]>([]);
  const { t } = useTranslation();
  const { user } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [formData, setFormData] = useState({
    first_name: '', last_name: '', email: '', password: '', role_id: '', is_provider: false
  });

  const fetchUsers = () => {
    axios.get(`${API_URL}/users`)
      .then(res => setUsers(res.data))
      .catch(err => {
        console.error(err);
        setError(err.response?.data?.message || err.message);
      });
  };

  useEffect(() => {
    fetchUsers();
  }, []);

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await axios.post(`${API_URL}/users`, {
        ...formData,
        organization_id: user?.organization_id,
        branch_id: user?.branch_id
      });
      setShowAddForm(false);
      setFormData({ first_name: '', last_name: '', email: '', password: '', role_id: '', is_provider: false });
      fetchUsers();
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to add user');
    }
  };

  const userList = !Array.isArray(users) ? [] : users;

  return (
    <div className="p-6">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold">{t('common.users_management')}</h1>
        <Button onClick={() => setShowAddForm(!showAddForm)}>
          {showAddForm ? t('common.cancel') : t('common.add')}
        </Button>
      </div>

      {error && <div className="mb-4 text-red-500">{error}</div>}

      {showAddForm && (
        <div className="bg-white rounded-lg shadow p-6 mb-6">
          <h2 className="text-lg font-semibold mb-4">{t('common.add')}</h2>
          <form onSubmit={handleAddUser} className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              required
              type="text"
              label={t('add_patient.first_name')}
              value={formData.first_name}
              onChange={e => setFormData({ ...formData, first_name: e.target.value })}
            />
            <Input
              required
              type="text"
              label={t('add_patient.last_name')}
              value={formData.last_name}
              onChange={e => setFormData({ ...formData, last_name: e.target.value })}
            />
            <Input
              required
              type="email"
              label={t('add_patient.email')}
              value={formData.email}
              onChange={e => setFormData({ ...formData, email: e.target.value })}
            />
            <Input
              required
              type="password"
              label={t('common.password')}
              value={formData.password}
              onChange={e => setFormData({ ...formData, password: e.target.value })}
            />
            <label className="flex items-center">
              <input
                type="checkbox"
                checked={formData.is_provider}
                onChange={e => setFormData({ ...formData, is_provider: e.target.checked })}
                className="me-2"
              />
              {t('common.is_provider_label')}
            </label>
            <div className="md:col-span-2 flex justify-end">
              <Button type="submit">{t('common.save')}</Button>
            </div>
          </form>
        </div>
      )}

      <div className="bg-white rounded-lg shadow overflow-hidden">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-6 py-3 text-start text-xs font-medium text-gray-500 uppercase tracking-wider">{t('patients.name')}</th>
              <th className="px-6 py-3 text-start text-xs font-medium text-gray-500 uppercase tracking-wider">{t('add_patient.email')}</th>
              <th className="px-6 py-3 text-start text-xs font-medium text-gray-500 uppercase tracking-wider">{t('common.status')}</th>
              <th className="px-6 py-3 text-start text-xs font-medium text-gray-500 uppercase tracking-wider">{t('common.role')}</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {userList.map(u => (
              <tr key={u.id}>
                <td className="px-6 py-4 whitespace-nowrap">
                  <div className="text-sm font-medium text-gray-900">{u.first_name} {u.last_name}</div>
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{u.email}</td>
                <td className="px-6 py-4 whitespace-nowrap">
                  <span className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${u.status === 'active' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>
                    {u.status === 'active' ? t('common.active') : t('common.inactive')}
                  </span>
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                  {u.is_provider ? t('common.provider') : t('common.staff')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
