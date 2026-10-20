import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Inbox, Lock, Search } from 'lucide-react';
import { Alert, Badge, Button, Input, PageHeader, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, useToast } from '@clinic/ui';
import * as api from '../api/operations';
import type { StaffHit, SupportAction } from '../api/operations';
import { isApiError } from '../api/client';
import ReasonDialog from '../components/ReasonDialog';
import { dateLocale } from '@clinic/ui/date-locale';

const ACTIONS: SupportAction[] = ['unlock', 'reset-link', 'revoke-sessions'];

/**
 * Staff search (contracts/ui.md, MVP v1.22 §25 P28): find a person across clinics by e-mail or name, then unlock them,
 * send a reset link to their own address, or end their sessions — search, the action, a reason: three clicks. Metadata only.
 */
export default function StaffSearch() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<StaffHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ user: StaffHit; action: SupportAction } | null>(null);

  const search = async (event: FormEvent) => {
    event.preventDefault();
    if (q.trim().length < 3) {
      setError(t('staff.min_chars'));
      return;
    }
    setError(null);
    try {
      setRows(await api.searchStaff(q.trim()));
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  };

  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(dateLocale(i18n.language)) : t('tenants.never'));

  return (
    <>
      <PageHeader title={t('staff.title')} subtitle={t('staff.subtitle')} />
      <form onSubmit={search} role="search" className="mb-ds-5 flex flex-wrap items-end gap-ds-3">
        <div className="min-w-0 flex-1 sm:max-w-md">
          <Input name="q" label={t('staff.search')} hint={t('staff.search_hint')} value={q} dir="ltr" onChange={(e) => setQ(e.target.value)} />
        </div>
        <Button type="submit">
          <Search className="h-4 w-4" aria-hidden="true" />
          {t('staff.search_button')}
        </Button>
      </form>
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      {rows && (
        <TableCard title={t('staff.results')}>
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('admins.name')}</TableHeaderCell>
                <TableHeaderCell>{t('admins.email')}</TableHeaderCell>
                <TableHeaderCell>{t('staff.clinic')}</TableHeaderCell>
                <TableHeaderCell>{t('admins.status')}</TableHeaderCell>
                <TableHeaderCell>{t('admins.last_sign_in')}</TableHeaderCell>
                <TableHeaderCell>{null}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.length === 0 && <TableEmpty colSpan={6} icon={<Inbox className="h-8 w-8" aria-hidden="true" />} message={t('staff.empty')} />}
              {rows.map((user) => (
                <TableRow key={user.id} data-testid={`staff-${user.id}`}>
                  <TableCell>{user.name}</TableCell>
                  <TableCell>
                    <span dir="ltr">{user.email}</span>
                  </TableCell>
                  <TableCell>
                    <Link to={`/tenants/${user.organization.id}`} className="text-primary hover:underline">
                      {i18n.language === 'ar' && user.organization.name_ar ? user.organization.name_ar : user.organization.name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <span className="inline-flex items-center gap-ds-2">
                      <Badge variant={user.status === 'active' ? 'success' : 'secondary'}>{t(`tenant.user_statuses.${user.status}`, { defaultValue: user.status })}</Badge>
                      {user.locked && (
                        <Badge variant="warning">
                          <Lock className="me-1 inline h-3 w-3" aria-hidden="true" />
                          {t('tenant.locked')}
                        </Badge>
                      )}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-text-secondary">{when(user.last_login_at)}</TableCell>
                  <TableCell>
                    <TableActions>
                      {ACTIONS.map((action) => (
                        <Button key={action} size="sm" variant="secondary" onClick={() => setPending({ user, action })}>
                          {t(`staff.actions.${action}`)}
                        </Button>
                      ))}
                    </TableActions>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      )}
      <ReasonDialog
        open={pending !== null}
        title={pending ? t(`staff.actions.${pending.action}_title`, { name: pending.user.name }) : ''}
        explain={pending ? t(`staff.actions.${pending.action}_explain`, { email: pending.user.email }) : ''}
        confirmLabel={pending ? t(`staff.actions.${pending.action}`) : ''}
        onClose={() => setPending(null)}
        onConfirm={async (reason) => {
          if (!pending) return;
          const updated = await api.supportAction(pending.user.id, pending.action, reason);
          setRows((current) => (current ?? []).map((r) => (r.id === updated.id ? updated : r)));
          toast.show({ variant: 'success', message: t(`staff.actions.${pending.action}_done`) });
        }}
      />
    </>
  );
}
