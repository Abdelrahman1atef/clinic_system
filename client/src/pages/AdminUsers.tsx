import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Inbox, UserCog, UserPlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import * as usersApi from '../api/users';
import { isApiError } from '../api/client';
import { useFieldErrors } from '../hooks/useFieldErrors';
import {
  Alert,
  AvatarCell,
  Badge,
  Button,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
  Table,
  TableBody,
  TableCard,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeaderCell,
  TableRow,
  useToast,
} from '../components/ui';

const emptyForm = { first_name: '', last_name: '', email: '', password: '', is_provider: 'false' };
const COLUMNS = 4;

export default function AdminUsers() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const toast = useToast();
  const [users, setUsers] = useState<usersApi.User[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formData, setFormData] = useState(emptyForm);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const firstField = useRef<HTMLInputElement>(null);

  const fetchUsers = useCallback(async () => {
    try {
      setUsers(await usersApi.list());
      setListError(null);
    } catch (err) {
      setListError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  const openModal = () => {
    reset();
    setFormData(emptyForm);
    setOpen(true);
  };

  const closeModal = () => {
    setOpen(false);
    reset();
  };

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
      setOpen(false);
      setFormData(emptyForm);
      toast.show({ variant: 'success', message: t('messages.user_created') });
      await fetchUsers();
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const statusLabel = (status: usersApi.User['status']) => t(`users.status_${status}`);
  const statusVariant = (status: usersApi.User['status']) => (status === 'active' ? 'success' : status === 'suspended' ? 'warning' : 'danger');

  return (
    <div>
      <PageHeader
        title={t('users.title')}
        icon={<UserCog />}
        actions={
          <Button onClick={openModal}>
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            {t('users.add_user')}
          </Button>
        }
      />

      {listError && (
        <Alert variant="error" className="mb-ds-5">
          {listError}
        </Alert>
      )}

      <TableCard title={t('users.title')} actions={<Badge variant="secondary">{users.length}</Badge>}>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('users.name')}</TableHeaderCell>
              <TableHeaderCell>{t('users.email')}</TableHeaderCell>
              <TableHeaderCell>{t('users.status')}</TableHeaderCell>
              <TableHeaderCell>{t('users.role')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={COLUMNS}>
                  <span className="sr-only">{t('common.loading')}</span>
                  <div className="flex flex-col gap-ds-2 py-ds-2" aria-hidden="true">
                    <Skeleton />
                    <Skeleton />
                  </div>
                </TableCell>
              </TableRow>
            ) : users.length === 0 ? (
              <TableEmpty message={t('common.no_results')} colSpan={COLUMNS} icon={<Inbox />} />
            ) : (
              users.map((u) => (
                <TableRow key={u.id}>
                  <TableCell>
                    <AvatarCell name={`${u.first_name} ${u.last_name}`} />
                  </TableCell>
                  <TableCell className="text-text-secondary" dir="ltr">
                    {u.email}
                  </TableCell>
                  <TableCell>
                    <Badge variant={statusVariant(u.status)}>{statusLabel(u.status)}</Badge>
                  </TableCell>
                  <TableCell className="text-text-secondary">{u.is_provider ? t('common.provider') : t('common.staff')}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableCard>

      <Modal
        open={open}
        onClose={closeModal}
        title={t('users.add_user_title')}
        initialFocusRef={firstField}
        footer={
          <>
            <Button variant="secondary" onClick={closeModal}>
              {t('users.cancel')}
            </Button>
            <Button type="submit" form="add-user-form" isLoading={saving}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form id="add-user-form" onSubmit={handleAddUser} className="space-y-ds-4" noValidate>
          {banner && <Alert variant="error">{banner}</Alert>}
          <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
            <Input ref={firstField} required name="first_name" label={t('users.first_name')} value={formData.first_name} error={fieldErrors.first_name} onChange={handleChange} />
            <Input required name="last_name" label={t('users.last_name')} value={formData.last_name} error={fieldErrors.last_name} onChange={handleChange} />
            <Input required type="email" dir="ltr" name="email" label={t('users.email')} value={formData.email} error={fieldErrors.email} onChange={handleChange} />
            <Input required type="password" dir="ltr" name="password" label={t('common.password')} value={formData.password} error={fieldErrors.password} onChange={handleChange} />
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
        </form>
      </Modal>
    </div>
  );
}
