import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { CalendarClock, IdCard, Inbox, Mail, Send, ShieldCheck, ShieldOff, UserCheck, UserCog, UserPlus, UserX } from 'lucide-react';
import ProviderScheduleDialog from '../components/appointments/ProviderScheduleDialog';
import { ImageAvatar } from '../components/ImageAvatar';
import { UserDetailsDialog } from '../components/users/UserDetailsDialog';
import { InviteUserDialog } from '../components/users/InviteUserDialog';
import { RolePicker } from '../components/users/RolePicker';
import { useBranchRooms } from '../components/users/useBranchRooms';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { usePermissions, roleDisplayName } from '../hooks/usePermissions';
import * as mfaApi from '../api/mfa';
import * as usersApi from '../api/users';
import * as rolesApi from '../api/roles';
import { isApiError } from '../api/client';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { joinName } from '../utils/names';
import { notifySetupChanged } from '../components/setup/setupSignal';
import {
  Alert,
  Badge,
  Button,
  Input,
  Modal,
  PageHeader,
  Select,
  Toggle,
  Skeleton,
  Table,
  TableActions,
  TableBody,
  TableCard,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeaderCell,
  TableRow,
  useToast,
} from '../components/ui';

/**
 * 064 (owner 2026-12-30): the sign-in name is the identifier now, the e-mail is optional, and the form asks for the
 * password twice with a control that shows what was typed. `staff_code` is the code the person carries in the branch the
 * form adds them to (the administrator's own branch) — one code per branch, so it travels with the branch, not the person.
 */
const emptyForm = {
  first_name: '', last_name: '', username: '', email: '', password: '', confirm_password: '',
  is_provider: false, employee_number: '', staff_code: '', default_room_id: '',
};
const COLUMNS = 6;

/** 064: the staff code of the branch this list is showing (the member's default branch), or `null` when none is set. */
const staffCodeOf = (u: usersApi.User): string | null => {
  const code = u.staff_codes?.find((c) => c.branch_id === u.branch_id)?.code ?? u.staff_codes?.[0]?.code ?? null;
  return code ? `${code}` : null;
};

/** #451: a person nobody named is called by their sign-in name, here and in the name of every action on their row. */
const fullName = (u: usersApi.User) => joinName([u.first_name, u.last_name]) || u.username || u.email || '';

// Audit 2026-10-19 (A1-1): these refusals already have the shell's own toast (EntitlementRefusal) — never a second one.
const SHELL_REFUSALS = ['plan_limit_reached', 'module_not_entitled', 'feature_not_entitled'];
const shownByShell = (err: unknown) =>
  isApiError(err) && err.status === 403 && SHELL_REFUSALS.includes(String((err.details as { code?: unknown } | undefined)?.code));

export default function AdminUsers() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { can, roles: myRoles } = usePermissions();
  const toast = useToast();
  const [users, setUsers] = useState<usersApi.User[]>([]);
  const [roles, setRoles] = useState<rolesApi.Role[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formData, setFormData] = useState(emptyForm);
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  // 014 P3 (S003-1): ticking Doctor turns Provider on — until the user sets Provider themselves.
  const [providerTouched, setProviderTouched] = useState(false);
  const [rolesError, setRolesError] = useState<string | undefined>();
  // 064: the two passwords are compared here (the server never sees the second one) — a mismatch is the screen's own error.
  const [confirmError, setConfirmError] = useState<string | undefined>();
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const firstField = useRef<HTMLInputElement>(null);

  // Edit-roles dialog
  const [editing, setEditing] = useState<usersApi.User | null>(null);
  const [editRoles, setEditRoles] = useState<string[]>([]);
  // Reception walk (US-REC-03/04): a doctor added without *Provider* could never be booked — the flag is editable here.
  const [editProvider, setEditProvider] = useState(false);
  const [editProviderTouched, setEditProviderTouched] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [scheduleFor, setScheduleFor] = useState<usersApi.User | null>(null);
  // 021 US18 (FR-116): employee number, default room and photo of one user.
  const [detailsFor, setDetailsFor] = useState<usersApi.User | null>(null);
  // 028 (FR-035): clearing another member's second factor is confirmed first.
  const [resetFactorFor, setResetFactorFor] = useState<usersApi.User | null>(null);
  const [resettingFactor, setResettingFactor] = useState(false);
  // 031 (§6 rule 25): the invite dialog and the row whose link is being sent again.
  const [inviting, setInviting] = useState(false);
  const [resendingFor, setResendingFor] = useState<string | null>(null);
  // Audit 2026-10-19 (A1-1): deactivate / reactivate another member's account (`status`), confirmed first. There is no
  // separate *Delete*: `DELETE /users/:id` is "deactivate user" (spec §6), the account would stay listed as inactive.
  const [statusFor, setStatusFor] = useState<{ user: usersApi.User; status: 'active' | 'inactive' } | null>(null);
  const [accountBusy, setAccountBusy] = useState(false);
  // The add form's rooms: the new user joins the administrator's branch.
  const addRooms = useBranchRooms(open ? user?.branch_id : null);

  const canWrite = can('users', 'write');
  // Only owners may hand out or take away the owner role (spec §6 / research R7).
  const lockedSlugs = myRoles.includes('owner') ? [] : ['owner'];
  // Live walk 2026-10-20 (MVP v1.29 §6 rule 26): another Owner's status and second factor are an Owner's to change — the
  // actions are not offered to anyone else (the API refuses them anyway).
  const ownerLocked = (member: usersApi.User) => !myRoles.includes('owner') && member.roles.some((r) => r.slug === 'owner');

  const fetchUsers = useCallback(async () => {
    try {
      const [list, roleList] = await Promise.all([usersApi.list(), can('roles', 'read') ? rolesApi.list() : Promise.resolve([] as rolesApi.Role[])]);
      setUsers(list);
      setRoles(roleList);
      setListError(null);
    } catch (err) {
      setListError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [t, can]);

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  const openModal = () => {
    reset();
    setRolesError(undefined);
    setConfirmError(undefined);
    setFormData(emptyForm);
    setSelectedRoles([]);
    setProviderTouched(false);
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
    if (selectedRoles.length === 0) {
      setRolesError(t('users.roles_required'));
      return;
    }
    setRolesError(undefined);
    // 064: the second password must match the first — checked before anything is sent, on the field itself.
    if (formData.password !== formData.confirm_password) {
      setConfirmError(t('users.password_mismatch'));
      return;
    }
    setConfirmError(undefined);
    setSaving(true);
    try {
      await usersApi.create({
        first_name: formData.first_name,
        last_name: formData.last_name,
        username: formData.username.trim(),
        // 064: the e-mail is optional — an empty field is no address at all, never an empty string.
        email: formData.email.trim() || null,
        password: formData.password,
        is_provider: formData.is_provider,
        branch_id: user?.branch_id ?? '',
        role_ids: selectedRoles,
        employee_number: formData.employee_number.trim() || undefined,
        staff_code: formData.staff_code.trim() || undefined,
        default_room_id: formData.default_room_id || undefined,
      });
      setOpen(false);
      setFormData(emptyForm);
      toast.show({ variant: 'success', message: t('messages.user_created') });
      // 049 (MVP v1.47 §5 SR7): a new provider (or member) changes the *Finish setup* list.
      notifySetupChanged();
      await fetchUsers();
    } catch (err) {
      setFromError(err);
      if (isApiError(err) && err.fieldErrors.role_ids) setRolesError(err.fieldErrors.role_ids);
    } finally {
      setSaving(false);
    }
  };

  const openEditRoles = (u: usersApi.User) => {
    setEditError(null);
    setEditRoles(u.roles.map((r) => r.id));
    setEditProvider(u.is_provider);
    setEditProviderTouched(false);
    setEditing(u);
  };

  const handleSaveRoles = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (editRoles.length === 0) {
      setEditError(t('users.roles_required'));
      return;
    }
    setEditSaving(true);
    setEditError(null);
    try {
      if (editProvider !== editing.is_provider) await usersApi.update(editing.id, { is_provider: editProvider });
      await usersApi.setRoles(editing.id, editRoles);
      setEditing(null);
      toast.show({ variant: 'success', message: t('users.roles_saved') });
      notifySetupChanged();
      await fetchUsers();
    } catch (err) {
      setEditError(isApiError(err) ? err.fieldErrors.role_ids ?? err.message : t('errors.unexpected'));
    } finally {
      setEditSaving(false);
    }
  };

  const handleResetFactor = async () => {
    if (!resetFactorFor) return;
    setResettingFactor(true);
    try {
      await mfaApi.resetFor(resetFactorFor.id);
      setResetFactorFor(null);
      toast.show({ variant: 'success', message: t('mfa.reset_done') });
      await fetchUsers();
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setResettingFactor(false);
    }
  };

  const handleResendInvitation = async (u: usersApi.User) => {
    setResendingFor(u.id);
    try {
      await usersApi.resendInvitation(u.id);
      toast.show({ variant: 'success', message: t('users.invite_sent', { email: u.email }) });
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setResendingFor(null);
    }
  };

  /** Saves a confirmed status change; a refusal (the last Owner, an Owner's account, the plan) is shown over the dialog. */
  const handleStatusChange = async () => {
    if (!statusFor) return;
    const { user: member, status } = statusFor;
    setAccountBusy(true);
    try {
      await usersApi.update(member.id, { status });
      setStatusFor(null);
      toast.show({ variant: 'success', message: t(status === 'active' ? 'users.reactivated' : 'users.deactivated', { name: fullName(member) }) });
      await fetchUsers();
    } catch (err) {
      if (!shownByShell(err)) toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setAccountBusy(false);
    }
  };

  const statusLabel = (status: usersApi.User['status']) => t(`users.status_${status}`);
  const statusVariant = (status: usersApi.User['status']) =>
    status === 'active' ? 'success' : status === 'invited' ? 'info' : status === 'suspended' ? 'warning' : 'danger';

  return (
    <div>
      <PageHeader
        title={t('users.title')}
        icon={<UserCog />}
        actions={
          canWrite && (
            <>
              {/* 031 (§6 rule 25): the person sets their own password from an e-mailed link. */}
              <Button onClick={() => setInviting(true)}>
                <Mail className="h-4 w-4" aria-hidden="true" />
                {t('users.invite')}
              </Button>
              <Button variant="secondary" onClick={openModal}>
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                {t('users.add_user')}
              </Button>
            </>
          )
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
              <TableHeaderCell>{t('users.username')}</TableHeaderCell>
              <TableHeaderCell>{t('users.roles')}</TableHeaderCell>
              <TableHeaderCell>{t('users.status')}</TableHeaderCell>
              <TableHeaderCell>{t('mfa.factor_column')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('common.actions')}</TableHeaderCell>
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
                <TableRow openOnClick key={u.id}>
                  <TableCell>
                    <div className="flex min-w-0 items-center gap-ds-2">
                      <ImageAvatar size="sm" name={fullName(u)} src={u.avatar_url} />
                      <div className="min-w-0">
                        <div className="truncate text-md font-medium text-text">{fullName(u)}</div>
                        <div className="truncate text-[12px] text-text-secondary">
                          {[u.is_provider ? t('common.provider') : t('common.staff'), u.employee_number, staffCodeOf(u)].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="text-text-secondary" dir="ltr">
                    {/* 064: the sign-in name, with the address beneath it when the clinic holds one. */}
                    <div className="truncate">{u.username ?? '—'}</div>
                    {u.email && <div className="truncate text-[12px] text-text-faint">{u.email}</div>}
                  </TableCell>
                  <TableCell>
                    {u.roles?.length ? (
                      <div className="flex flex-wrap gap-ds-1">
                        {u.roles.map((r) => (
                          <Badge key={r.id} variant={r.slug === 'owner' ? 'primary' : 'neutral'}>
                            {roleDisplayName(r.slug, t)}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <span className="text-text-faint">{t('users.no_roles')}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant={statusVariant(u.status)}>{statusLabel(u.status)}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={u.mfa_enrolled_at ? 'success' : 'neutral'}>{u.mfa_enrolled_at ? t('mfa.on') : t('mfa.off')}</Badge>
                  </TableCell>
                  <TableCell align="end">
                    {canWrite && (
                      <TableActions>
                        {u.status === 'invited' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            isLoading={resendingFor === u.id}
                            onClick={() => void handleResendInvitation(u)}
                            aria-label={`${t('users.invite_again')}: ${fullName(u)}`}
                          >
                            <Send className="h-4 w-4" aria-hidden="true" />
                            {t('users.invite_again')}
                          </Button>
                        )}
                        <Button data-row-details variant="ghost" size="sm" onClick={() => setDetailsFor(u)} aria-label={`${t('users.edit_details')}: ${fullName(u)}`}>
                          <IdCard className="h-4 w-4" aria-hidden="true" />
                          {t('users.edit_details')}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => openEditRoles(u)} aria-label={`${t('users.edit_roles')}: ${fullName(u)}`}>
                          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                          {t('users.edit_roles')}
                        </Button>
                        {u.mfa_enrolled_at && u.id !== user?.id && !ownerLocked(u) && (
                          <Button variant="ghost" size="sm" onClick={() => setResetFactorFor(u)} aria-label={`${t('mfa.reset_factor')}: ${fullName(u)}`}>
                            <ShieldOff className="h-4 w-4" aria-hidden="true" />
                            {t('mfa.reset_factor')}
                          </Button>
                        )}
                        {u.is_provider && (
                          <Button variant="ghost" size="sm" onClick={() => setScheduleFor(u)} aria-label={`${t('schedule.edit')}: ${fullName(u)}`}>
                            <CalendarClock className="h-4 w-4" aria-hidden="true" />
                            {t('schedule.edit')}
                          </Button>
                        )}
                        {/* Audit 2026-10-19 (A1-1): never on one's own row; an invited member's link dies with the deactivation. */}
                        {u.id !== user?.id && !ownerLocked(u) && (u.status === 'active' || u.status === 'invited') && (
                          <Button variant="ghost" size="sm" className="hover:text-danger" onClick={() => setStatusFor({ user: u, status: 'inactive' })} aria-label={`${t('users.deactivate')}: ${fullName(u)}`}>
                            <UserX className="h-4 w-4" aria-hidden="true" />
                            {t('users.deactivate')}
                          </Button>
                        )}
                        {u.id !== user?.id && !ownerLocked(u) && (u.status === 'inactive' || u.status === 'suspended') && (
                          <Button variant="ghost" size="sm" onClick={() => setStatusFor({ user: u, status: 'active' })} aria-label={`${t('users.reactivate')}: ${fullName(u)}`}>
                            <UserCheck className="h-4 w-4" aria-hidden="true" />
                            {t('users.reactivate')}
                          </Button>
                        )}
                      </TableActions>
                    )}
                  </TableCell>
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
            {/* 064: the sign-in name replaces the e-mail as the identifier; the e-mail stays as the optional second fact. */}
            <div className="min-w-0">
              <Input required dir="ltr" name="username" maxLength={40} autoComplete="off" label={t('users.username')} value={formData.username} error={fieldErrors.username} onChange={handleChange} />
              <p className="mt-ds-1 text-sm text-text-secondary">{t('users.username_hint')}</p>
            </div>
            <div className="min-w-0">
              <Input type="email" dir="ltr" name="email" label={t('users.email_optional')} value={formData.email} error={fieldErrors.email} onChange={handleChange} />
              <p className="mt-ds-1 text-sm text-text-secondary">{t('users.email_optional_hint')}</p>
            </div>
            {/* 064: the password twice, each with the kit's own control to show what was typed. */}
            <Input required type="password" revealable dir="ltr" name="password" autoComplete="new-password" label={t('common.password')} value={formData.password} error={fieldErrors.password} onChange={handleChange} />
            <Input
              required
              type="password"
              revealable
              dir="ltr"
              name="confirm_password"
              autoComplete="new-password"
              label={t('users.confirm_password')}
              value={formData.confirm_password}
              error={confirmError}
              onChange={(e) => {
                handleChange(e);
                setConfirmError(undefined);
              }}
            />
            <div className="min-w-0"><Input dir="ltr" name="employee_number" maxLength={30} label={t('users.employee_number')} value={formData.employee_number} error={fieldErrors.employee_number} onChange={handleChange} />
              <p className="mt-ds-1 text-sm text-text-secondary">{t('users.employee_number_audit_hint')}</p>
            </div>
            {/* 064: the staff code of this branch — the clinic's own code, shown in the operations and the audit trail. */}
            <div className="min-w-0">
              <Input dir="ltr" name="staff_code" maxLength={30} label={t('users.staff_code')} value={formData.staff_code} error={fieldErrors.staff_codes} onChange={handleChange} />
              <p className="mt-ds-1 text-sm text-text-secondary">{t('users.staff_code_hint')}</p>
            </div>
            <Select
              name="default_room_id"
              label={t('users.default_room')}
              value={formData.default_room_id}
              error={fieldErrors.default_room_id}
              options={[{ value: '', label: t('users.no_room') }, ...addRooms]}
              onChange={handleChange}
            />
            <div className="flex items-end pb-ds-2">
              <Toggle
                name="is_provider"
                label={t('common.is_provider_label')}
                checked={formData.is_provider}
                onChange={(checked) => {
                  setProviderTouched(true);
                  setFormData((prev) => ({ ...prev, is_provider: checked }));
                }}
              />
            </div>
          </div>
          <RolePicker
            roles={roles}
            selected={selectedRoles}
            onChange={(ids) => {
              const doctorId = roles.find((r) => r.slug === 'doctor')?.id;
              if (doctorId && !providerTouched && ids.includes(doctorId) && !selectedRoles.includes(doctorId)) {
                setFormData((prev) => ({ ...prev, is_provider: true }));
              }
              setSelectedRoles(ids);
            }}
            error={rolesError}
            disabledSlugs={lockedSlugs}
          />
        </form>
      </Modal>

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={t('users.edit_roles_title', { name: editing ? fullName(editing) : '' })}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="edit-roles-form" isLoading={editSaving}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form id="edit-roles-form" onSubmit={handleSaveRoles} className="space-y-ds-4" noValidate>
          {editError && <Alert variant="error">{editError}</Alert>}
          <RolePicker
            roles={roles}
            selected={editRoles}
            onChange={(ids) => {
              // Same rule as the add form: giving someone the Doctor role makes them bookable unless the switch was set by hand.
              const doctorId = roles.find((r) => r.slug === 'doctor')?.id;
              if (doctorId && !editProviderTouched && ids.includes(doctorId) && !editRoles.includes(doctorId)) setEditProvider(true);
              setEditRoles(ids);
            }}
            disabledSlugs={lockedSlugs}
          />
          <Toggle
            name="edit_is_provider"
            label={t('common.is_provider_label')}
            checked={editProvider}
            onChange={(checked) => {
              setEditProviderTouched(true);
              setEditProvider(checked);
            }}
          />
          <p className="text-sm text-text-secondary">{t('users.provider_hint')}</p>
        </form>
      </Modal>

      {inviting && (
        <InviteUserDialog
          open
          roles={roles}
          lockedSlugs={lockedSlugs}
          onClose={() => setInviting(false)}
          onInvited={() => {
            setInviting(false);
            void fetchUsers();
          }}
        />
      )}

      <UserDetailsDialog user={detailsFor} onClose={() => setDetailsFor(null)} onSaved={() => void fetchUsers()} />

      <ProviderScheduleDialog provider={scheduleFor} onClose={() => setScheduleFor(null)} onSaved={() => toast.show({ variant: 'success', message: t('schedule.saved') })} />
      <Modal
        open={!!resetFactorFor}
        size="sm"
        onClose={() => setResetFactorFor(null)}
        title={t('mfa.reset_factor')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setResetFactorFor(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" isLoading={resettingFactor} onClick={() => void handleResetFactor()}>
              {t('mfa.reset_factor')}
            </Button>
          </>
        }
      >
        <p className="text-md text-text-secondary">
          {t('mfa.reset_confirm', { name: resetFactorFor ? fullName(resetFactorFor) : '' })}
        </p>
      </Modal>

      {/* Audit 2026-10-19 (A1-1): deactivate / reactivate, confirmed with the person's name. */}
      <Modal
        open={!!statusFor}
        size="sm"
        onClose={() => setStatusFor(null)}
        title={t(statusFor?.status === 'active' ? 'users.reactivate_title' : 'users.deactivate_title')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setStatusFor(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant={statusFor?.status === 'active' ? 'primary' : 'danger'} isLoading={accountBusy} onClick={() => void handleStatusChange()}>
              {t(statusFor?.status === 'active' ? 'users.reactivate' : 'users.deactivate')}
            </Button>
          </>
        }
      >
        <p className="text-md text-text-secondary">
          {statusFor && t(statusFor.status === 'active' ? 'users.reactivate_confirm' : 'users.deactivate_confirm', { name: fullName(statusFor.user) })}
        </p>
      </Modal>
    </div>
  );
}
