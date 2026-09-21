import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import * as usersApi from '../api/users';
import { isApiError } from '../api/client';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { Button } from '../components/ui/Button';
import { Alert } from '../components/ui/Alert';

const emptyForm = { first_name: '', last_name: '', email: '', password: '', is_provider: 'false' };

export default function AdminUsers() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [users, setUsers] = useState<usersApi.User[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formData, setFormData] = useState(emptyForm);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const fetchUsers = useCallback(async () => {
    try {
      setUsers(await usersApi.list());
      setListError(null);
    } catch (err) {
      setListError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  }, [t]);

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  const handleChange = (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    clearField(name);
  };

  const handleAddUser = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    setSaving(true);
    try {
      await usersApi.create({
        first_name: formData.first_name,
        last_name: formData.last_name,
        email: formData.email,
        password: formData.password,
        is_provider: formData.is_provider === 'true',
        organization_id: user?.organization_id ?? '',
        branch_id: user?.branch_id ?? '',
      });
      setShowAddForm(false);
      setFormData(emptyForm);
      await fetchUsers();
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const statusLabel = (status: usersApi.User['status']) => t(`users.status_${status}`);

  return (
    <div className="p-6">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold">{t('users.title')}</h1>
        <Button onClick={() => { setShowAddForm((v) => !v); reset(); }}>
          {showAddForm ? t('common.cancel') : t('users.add_user')}
        </Button>
      </div>

      {listError && <Alert variant="error" className="mb-4">{listError}</Alert>}

      {showAddForm && (
        <div className="bg-white rounded-lg shadow p-6 mb-6">
          <h2 className="text-lg font-semibold mb-4">{t('users.add_user')}</h2>
          <form onSubmit={handleAddUser} className="space-y-4" noValidate>
            {banner && <Alert variant="error">{banner}</Alert>}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Input required name="first_name" label={t('users.first_name')} value={formData.first_name} error={fieldErrors.first_name} onChange={handleChange} />
              <Input required name="last_name" label={t('users.last_name')} value={formData.last_name} error={fieldErrors.last_name} onChange={handleChange} />
              <Input required type="email" name="email" label={t('users.email')} value={formData.email} error={fieldErrors.email} onChange={handleChange} />
              <Input required type="password" name="password" label={t('common.password')} value={formData.password} error={fieldErrors.password} onChange={handleChange} />
              <Select
                name="is_provider"
                label={t('common.is_provider_label')}
                value={formData.is_provider}
                error={fieldErrors.is_provider}
                onChange={handleChange}
                options={[
                  { value: 'false', label: t('common.no') },
                  { value: 'true', label: t('common.yes') },
                ]}
              />
            </div>
            <div className="flex justify-end">
              <Button type="submit" isLoading={saving}>{t('common.save')}</Button>
            </div>
          </form>
        </div>
      )}

      <div className="bg-white rounded-lg shadow overflow-hidden">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-6 py-3 text-start text-xs font-medium text-gray-500 uppercase tracking-wider">{t('users.name')}</th>
              <th className="px-6 py-3 text-start text-xs font-medium text-gray-500 uppercase tracking-wider">{t('users.email')}</th>
              <th className="px-6 py-3 text-start text-xs font-medium text-gray-500 uppercase tracking-wider">{t('users.status')}</th>
              <th className="px-6 py-3 text-start text-xs font-medium text-gray-500 uppercase tracking-wider">{t('users.role')}</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="px-6 py-4 whitespace-nowrap">
                  <div className="text-sm font-medium text-gray-900">{u.first_name} {u.last_name}</div>
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{u.email}</td>
                <td className="px-6 py-4 whitespace-nowrap">
                  <span className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${u.status === 'active' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>
                    {statusLabel(u.status)}
                  </span>
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{u.is_provider ? t('common.provider') : t('common.staff')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
