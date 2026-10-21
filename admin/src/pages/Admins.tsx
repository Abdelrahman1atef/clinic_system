import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyRound, Plus, UserCheck, UserX } from 'lucide-react';
import {
  Alert, Badge, Button, Input, Modal, PageHeader, Select, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead,
  TableHeaderCell, TableRow, useToast, type BadgeVariant,
} from '@clinic/ui';
import * as adminsApi from '../api/admins';
import type { AdminRow } from '../api/admins';
import type { PlatformRole } from '../api/auth';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { dateLocale } from '@clinic/ui/date-locale';

const ROLES: PlatformRole[] = ['platform_owner', 'platform_support', 'platform_finance', 'platform_viewer'];

const STATUS_VARIANT: Record<AdminRow['status'], BadgeVariant> = {
  active: 'success',
  invited: 'info',
  pending_factor: 'warning',
  deactivated: 'secondary',
};

type Confirmation = { kind: 'deactivate' | 'reactivate' | 'reset'; admin: AdminRow };

/** Administrators (owner only): the table, *Invite*, role change, deactivate / reactivate and *Reset authenticator*. */
export default function Admins() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { admin: me } = useAuth();
  const [rows, setRows] = useState<AdminRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<PlatformRole>('platform_support');
  const [inviting, setInviting] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const roleOptions = ROLES.map((value) => ({ value, label: t(`roles.${value}`) }));

  const load = useCallback(async () => {
    try {
      setRows(await adminsApi.list());
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const closeInvite = () => {
    setInviteOpen(false);
    setName('');
    setEmail('');
    setRole('platform_support');
    reset();
  };

  const invite = async (event: FormEvent) => {
    event.preventDefault();
    reset();
    setInviting(true);
    try {
      await adminsApi.invite({ name, email, role });
      toast.show({ variant: 'success', message: t('admins.invited') });
      closeInvite();
      await load();
    } catch (err) {
      setFromError(err);
    } finally {
      setInviting(false);
    }
  };

  const changeRole = async (row: AdminRow, next: PlatformRole) => {
    try {
      await adminsApi.update(row.id, { role: next });
      toast.show({ variant: 'success', message: t('admins.updated') });
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }) });
    }
    await load();
  };

  const confirm = async () => {
    if (!confirmation) return;
    setBusy(true);
    setConfirmError(null);
    try {
      const { kind, admin } = confirmation;
      if (kind === 'deactivate') await adminsApi.update(admin.id, { status: 'deactivated' });
      else if (kind === 'reactivate') await adminsApi.update(admin.id, { status: 'active' });
      else await adminsApi.resetFactor(admin.id);
      toast.show({ variant: 'success', message: t(kind === 'reset' ? 'admins.factor_reset' : 'admins.updated') });
      setConfirmation(null);
      await load();
    } catch (err) {
      setConfirmError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  const formatDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString(dateLocale(i18n.language)) : t('admins.never'));

  return (
    <>
      <PageHeader
        title={t('admins.title')}
        actions={
          <Button onClick={() => setInviteOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('admins.invite')}
          </Button>
        }
      />
      {error && (
        <Alert variant="error" className="mb-ds-4">
          {error}
        </Alert>
      )}
      <TableCard>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('admins.name')}</TableHeaderCell>
              <TableHeaderCell>{t('admins.email')}</TableHeaderCell>
              <TableHeaderCell>{t('admins.role')}</TableHeaderCell>
              <TableHeaderCell>{t('admins.status')}</TableHeaderCell>
              <TableHeaderCell>{t('admins.last_sign_in')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('admins.actions')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows === null && !error && (
              <TableRow>
                <TableCell colSpan={6}>
                  <Skeleton className="h-6 w-full" />
                </TableCell>
              </TableRow>
            )}
            {rows?.length === 0 && <TableEmpty colSpan={6} message={t('admins.empty')} />}
            {rows?.map((row) => {
              const self = row.id === me?.id;
              return (
                <TableRow key={row.id}>
                  <TableCell>{row.name}</TableCell>
                  <TableCell>
                    <span dir="ltr">{row.email}</span>
                  </TableCell>
                  <TableCell>
                    <Select
                      aria-label={t('admins.role_of', { name: row.name })}
                      value={row.role}
                      options={roleOptions}
                      disabled={row.status === 'deactivated'}
                      onChange={(e) => void changeRole(row, e.target.value as PlatformRole)}
                    />
                  </TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[row.status]}>{t(`admins.statuses.${row.status}`)}</Badge>
                  </TableCell>
                  <TableCell>{formatDate(row.last_login_at)}</TableCell>
                  <TableCell align="end">
                    <TableActions>
                      {row.status === 'deactivated' ? (
                        <Button variant="secondary" size="sm" onClick={() => setConfirmation({ kind: 'reactivate', admin: row })}>
                          <UserCheck className="h-4 w-4" aria-hidden="true" />
                          {t('admins.reactivate')}
                        </Button>
                      ) : (
                        <Button variant="danger" size="sm" onClick={() => setConfirmation({ kind: 'deactivate', admin: row })}>
                          <UserX className="h-4 w-4" aria-hidden="true" />
                          {t('admins.deactivate')}
                        </Button>
                      )}
                      {!self && row.status !== 'deactivated' && row.status !== 'invited' && (
                        <Button variant="secondary" size="sm" onClick={() => setConfirmation({ kind: 'reset', admin: row })}>
                          <KeyRound className="h-4 w-4" aria-hidden="true" />
                          {t('admins.reset_factor')}
                        </Button>
                      )}
                    </TableActions>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableCard>

      <Modal
        open={inviteOpen}
        onClose={closeInvite}
        title={t('admins.invite')}
        footer={
          <>
            <Button variant="secondary" type="button" onClick={closeInvite}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="invite-form" isLoading={inviting}>
              {t('admins.send_invitation')}
            </Button>
          </>
        }
      >
        <form id="invite-form" onSubmit={invite} className="space-y-ds-4" noValidate>
          {banner && <Alert variant="error">{banner}</Alert>}
          <Input
            name="name"
            required
            label={t('admins.name')}
            value={name}
            error={fieldErrors.name}
            onChange={(e) => {
              setName(e.target.value);
              clearField('name');
            }}
          />
          <Input
            type="email"
            name="email"
            required
            label={t('admins.email')}
            value={email}
            error={fieldErrors.email}
            onChange={(e) => {
              setEmail(e.target.value);
              clearField('email');
            }}
          />
          <Select name="role" label={t('admins.role')} value={role} options={roleOptions} error={fieldErrors.role} onChange={(e) => setRole(e.target.value as PlatformRole)} />
        </form>
      </Modal>

      <Modal
        open={confirmation !== null}
        onClose={() => setConfirmation(null)}
        title={confirmation ? t(`admins.confirm.${confirmation.kind}_title`) : ''}
        size="sm"
        footer={
          <>
            <Button variant="secondary" type="button" onClick={() => setConfirmation(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="button" isLoading={busy} onClick={() => void confirm()}>
              {t('common.confirm')}
            </Button>
          </>
        }
      >
        {confirmation && <p className="text-md text-text-secondary">{t(`admins.confirm.${confirmation.kind}_body`, { name: confirmation.admin.name })}</p>}
        {confirmError && (
          <Alert variant="error" className="mt-ds-4">
            {confirmError}
          </Alert>
        )}
      </Modal>
    </>
  );
}
