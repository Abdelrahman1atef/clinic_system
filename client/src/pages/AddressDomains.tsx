import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Globe, RefreshCw, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as lifecycleApi from '../api/lifecycle';
import { isApiError } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';
import { useEntitlements } from '../hooks/useEntitlements';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { dateLocale } from '../utils/date';
import {
  Alert, Badge, Button, Card, Input, Modal, PageHeader, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead,
  TableHeaderCell, TableRow, useToast, type BadgeVariant,
} from '../components/ui';

const DOMAIN_BADGE: Record<lifecycleApi.DomainStatus, BadgeVariant> = { pending: 'warning', active: 'success', disabled: 'neutral' };
const CUSTOM_DOMAINS = 'org.custom_domains';

/**
 * 034 (MVP v1.30 §25 L12–L17, US5–US6): the clinic's *Address and domains* — its address name (`<name>.<base>` when
 * clinic addresses are on; changed by the Owner once a day, former names keep redirecting) and, on plans with custom
 * domains, its own domains with the DNS records to create, verified here and re-checked daily.
 */
export default function AddressDomains() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { can } = usePermissions();
  const { hasModule } = useEntitlements();
  const canWrite = can('domains', 'write');
  const domainsInPlan = hasModule(CUSTOM_DOMAINS);
  const [address, setAddress] = useState<lifecycleApi.AddressInfo | null>(null);
  const [domains, setDomains] = useState<lifecycleApi.CustomDomain[] | null>(null);
  const [slug, setSlug] = useState('');
  const [host, setHost] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Both are permanent in effect (a former name is never usable again; a removed host needs a new DNS record): ask first.
  const [confirmSlug, setConfirmSlug] = useState(false);
  const [removing, setRemoving] = useState<lifecycleApi.CustomDomain | null>(null);
  const slugErrors = useFieldErrors();
  const hostErrors = useFieldErrors();

  const load = useCallback(async () => {
    try {
      const [next, list] = await Promise.all([lifecycleApi.getAddress(), domainsInPlan ? lifecycleApi.listDomains() : Promise.resolve([])]);
      setAddress(next);
      setSlug(next.slug);
      setDomains(list);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  }, [domainsInPlan, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(dateLocale(i18n.language)) : '—');

  const askSlug = (e: FormEvent) => {
    e.preventDefault();
    if (slug.trim() && address && slug.trim() !== address.slug) setConfirmSlug(true);
  };

  const saveSlug = async () => {
    setConfirmSlug(false);
    slugErrors.reset();
    setBusy('slug');
    try {
      const next = await lifecycleApi.changeAddress(slug.trim());
      setAddress(next);
      setSlug(next.slug);
      toast.show({ variant: 'success', message: t('address.saved') });
    } catch (err) {
      slugErrors.setFromError(err);
    } finally {
      setBusy(null);
    }
  };

  const addDomain = async (e: FormEvent) => {
    e.preventDefault();
    hostErrors.reset();
    setBusy('add');
    try {
      await lifecycleApi.addDomain(host.trim());
      setHost('');
      toast.show({ variant: 'success', message: t('address.domain_added') });
      await load();
    } catch (err) {
      hostErrors.setFromError(err);
    } finally {
      setBusy(null);
    }
  };

  const act = async (key: string, action: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try {
      await action();
      toast.show({ variant: 'success', message: done });
      await load();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
      await load();
    } finally {
      setBusy(null);
    }
  };

  const removeDomain = async () => {
    const target = removing;
    setRemoving(null);
    if (target) await act(`remove-${target.id}`, () => lifecycleApi.removeDomain(target.id), t('address.removed'));
  };

  const listOf = (names: string[]) => new Intl.ListFormat(dateLocale(i18n.language), { type: 'unit' }).format(names);

  const statusLabel = (d: lifecycleApi.CustomDomain) =>
    d.status === 'disabled' && d.disabled_reason ? t(`address.disabled_${d.disabled_reason}`) : t(`address.domain_statuses.${d.status}`);

  return (
    <div>
      <PageHeader title={t('nav.address_domains')} icon={<Globe />} subtitle={t('address.subtitle')} />
      {error && (
        <Alert variant="error" className="mb-ds-4" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}
      {!address ? (
        <Skeleton />
      ) : (
        <div className="flex flex-col gap-ds-6">
          <Card title={t('address.name_title')}>
            <p className="mb-ds-4 text-md text-text-secondary">
              {address.host ? (
                <>
                  {t('address.reached_at')}{' '}
                  <a href={address.host} className="font-semibold text-primary hover:underline" dir="ltr">
                    {address.host.replace(/^https?:\/\//, '')}
                  </a>
                </>
              ) : (
                t('address.main_only')
              )}
            </p>
            {banner(slugErrors.banner)}
            <form className="flex flex-wrap items-end gap-ds-3" onSubmit={askSlug} noValidate>
              <div className="min-w-0 flex-1">
                <Input
                  name="slug"
                  dir="ltr"
                  label={t('address.name_label')}
                  hint={address.subdomains_enabled && address.base_domain ? t('address.name_hint', { example: `${slug || address.slug}.${address.base_domain}` }) : t('address.name_rules')}
                  value={slug}
                  disabled={!canWrite}
                  error={slugErrors.fieldErrors.slug}
                  onChange={(e) => {
                    setSlug(e.target.value.toLowerCase());
                    slugErrors.clearField('slug');
                  }}
                />
              </div>
              {canWrite && (
                <Button type="submit" isLoading={busy === 'slug'} disabled={slug.trim() === address.slug || !!address.can_change_at}>
                  {t('address.save')}
                </Button>
              )}
            </form>
            {address.can_change_at && <p className="mt-ds-3 text-sm text-text-secondary">{t('address.next_change', { when: when(address.can_change_at) })}</p>}
            {address.former.length > 0 && (
              <p className="mt-ds-3 text-sm text-text-secondary">
                {t('address.former', { names: listOf(address.former.map((f) => f.slug)) })}
              </p>
            )}
          </Card>

          <Card title={t('address.domains_title')}>
            {!domainsInPlan ? (
              <Alert variant="info">{t('address.domains_not_in_plan')}</Alert>
            ) : (
              <div className="flex flex-col gap-ds-4">
                <p className="text-md text-text-secondary">{t('address.domains_help')}</p>
                {canWrite && (
                  <form className="flex flex-wrap items-end gap-ds-3" onSubmit={addDomain} noValidate>
                    <div className="min-w-0 flex-1">
                      <Input
                        name="host"
                        dir="ltr"
                        label={t('address.domain_label')}
                        placeholder="app.example.com"
                        value={host}
                        error={hostErrors.fieldErrors.host ?? hostErrors.banner ?? undefined}
                        onChange={(e) => {
                          setHost(e.target.value);
                          hostErrors.clearField('host');
                        }}
                      />
                    </div>
                    <Button type="submit" isLoading={busy === 'add'} disabled={!host.trim()}>
                      {t('address.add_domain')}
                    </Button>
                  </form>
                )}
                <TableCard>
                  <Table>
                    <TableHead>
                      <TableRow>
                        <TableHeaderCell>{t('address.domain')}</TableHeaderCell>
                        <TableHeaderCell>{t('address.status')}</TableHeaderCell>
                        <TableHeaderCell>{t('address.records')}</TableHeaderCell>
                        <TableHeaderCell>
                          <span className="sr-only">{t('common.actions')}</span>
                        </TableHeaderCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {!domains || domains.length === 0 ? (
                        <TableEmpty colSpan={4} message={t('address.no_domains')} />
                      ) : (
                        domains.map((d) => (
                          <TableRow key={d.id}>
                            <TableCell>
                              <span dir="ltr" className="font-semibold text-text">
                                {d.host}
                              </span>
                            </TableCell>
                            <TableCell>
                              <Badge variant={DOMAIN_BADGE[d.status]}>{statusLabel(d)}</Badge>
                              {d.status === 'active' && d.check_failures > 0 && <p className="mt-ds-1 text-xs text-warning">{t('address.check_failing', { count: d.check_failures })}</p>}
                            </TableCell>
                            <TableCell>
                              {d.status !== 'disabled' && (
                                <dl className="space-y-ds-1 text-xs" dir="ltr">
                                  {d.records.map((r) => (
                                    <div key={r.type} className="flex flex-wrap gap-ds-2">
                                      <dt className="font-semibold text-text">{r.type}</dt>
                                      <dd className="break-all text-text-secondary">
                                        {r.name} → <code className="select-all">{r.value}</code>
                                      </dd>
                                    </div>
                                  ))}
                                </dl>
                              )}
                            </TableCell>
                            <TableCell>
                              {canWrite && d.status !== 'disabled' && (
                                <div className="flex justify-end gap-ds-2">
                                  {d.status === 'pending' && (
                                    <Button size="sm" variant="secondary" isLoading={busy === `verify-${d.id}`} onClick={() => void act(`verify-${d.id}`, () => lifecycleApi.verifyDomain(d.id), t('address.verified'))}>
                                      <RefreshCw aria-hidden className="h-4 w-4" />
                                      {t('address.verify')}
                                    </Button>
                                  )}
                                  <Button size="sm" variant="ghost" isLoading={busy === `remove-${d.id}`} onClick={() => setRemoving(d)}>
                                    <Trash2 aria-hidden className="h-4 w-4" />
                                    {t('address.remove')}
                                  </Button>
                                </div>
                              )}
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </TableCard>
              </div>
            )}
          </Card>
        </div>
      )}
      <Modal
        open={confirmSlug}
        onClose={() => setConfirmSlug(false)}
        title={t('address.confirm_title')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmSlug(false)}>
              {t('common.cancel')}
            </Button>
            <Button onClick={() => void saveSlug()}>{t('address.save')}</Button>
          </>
        }
      >
        <p className="text-md text-text">
          {t('address.confirm_body', { from: address?.slug ?? '', to: slug.trim() })}
        </p>
      </Modal>
      <Modal
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={t('address.remove_title', { host: removing?.host ?? '' })}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoving(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void removeDomain()}>
              {t('address.remove')}
            </Button>
          </>
        }
      >
        <p className="text-md text-text">{t('address.remove_body')}</p>
      </Modal>
    </div>
  );
}

const banner = (message: string | null) =>
  message ? (
    <Alert variant="error" className="mb-ds-4">
      {message}
    </Alert>
  ) : null;
