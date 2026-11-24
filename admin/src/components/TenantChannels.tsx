import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableHead, TableHeaderCell, TableRow, useToast } from '@clinic/ui';
import * as tenantsApi from '../api/tenants';
import type { ChannelName, ChannelSetting, ChannelStatus, ChannelWebhook } from '../api/tenants';
import { isApiError } from '../api/client';
import ChannelCredentialsDialog from './ChannelCredentialsDialog';
import ChannelWebhookDialog from './ChannelWebhookDialog';
import ReasonDialog from './ReasonDialog';
import { dateLocale } from '@clinic/ui/date-locale';

const NAMES: ChannelName[] = ['whatsapp', 'sms', 'email'];
const VARIANTS: Record<ChannelStatus, 'secondary' | 'success' | 'danger' | 'info'> = {
  not_connected: 'secondary', connected: 'success', error: 'danger', disabled: 'secondary', platform_default: 'info',
};

type Pending = { channel: ChannelName; kind: 'disable' | 'platform_on' | 'platform_off' };

/**
 * The clinic's sending channels as the operator sees them (contracts/ui.md *Channels*, MVP v1.22 §25 P3–P4): status,
 * sender, the hint of the stored secret and the last error — credentials are write-only. Actions follow the role: saving,
 * disabling and the platform sender need `channels:write` (a fresh code is asked for over the dialog), verifying needs
 * `channels:verify`. 044 (audit MSG-01): a hand-connected WhatsApp number's webhook address and verify token are shown
 * after saving it and again from *Webhook* (`channels:write`, a fresh code).
 */
export default function TenantChannels({ tenantId, canWrite, canVerify }: { tenantId: string; canWrite: boolean; canVerify: boolean }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [rows, setRows] = useState<ChannelSetting[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ChannelName | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState<ChannelName | null>(null);
  const [webhook, setWebhook] = useState<ChannelWebhook | null>(null);

  const load = useCallback(() => {
    tenantsApi
      .channels(tenantId)
      .then((items) => {
        setRows(items);
        setError(null);
      })
      .catch((err: unknown) => setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' })));
  }, [tenantId, t]);
  useEffect(load, [load]);

  const replace = (row: ChannelSetting) => setRows((current) => (current ?? []).map((r) => (r.channel === row.channel ? row : r)));

  const verify = async (channel: ChannelName) => {
    setBusy(channel);
    try {
      replace(await tenantsApi.verifyChannel(tenantId, channel));
      toast.show({ variant: 'success', message: t('channels.verified') });
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }) });
      load();
    } finally {
      setBusy(null);
    }
  };

  const showWebhook = async (channel: ChannelName) => {
    setBusy(channel);
    try {
      setWebhook(await tenantsApi.channelWebhook(tenantId, channel));
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }) });
    } finally {
      setBusy(null);
    }
  };

  if (error) return <Alert variant="error">{error}</Alert>;
  if (!rows) return <Skeleton className="h-32 w-full" />;

  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(dateLocale(i18n.language)) : '');

  return (
    <>
      <TableCard title={t('channels.title')}>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('channels.channel')}</TableHeaderCell>
              <TableHeaderCell>{t('admins.status')}</TableHeaderCell>
              <TableHeaderCell>{t('channels.sender')}</TableHeaderCell>
              <TableHeaderCell>{t('channels.credentials')}</TableHeaderCell>
              <TableHeaderCell>{t('channels.last_error')}</TableHeaderCell>
              <TableHeaderCell>{null}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {NAMES.map((channel) => {
              const row = rows.find((r) => r.channel === channel);
              const status: ChannelStatus = row?.status ?? 'platform_default';
              return (
                <TableRow openOnClick key={channel} data-testid={`channel-${channel}`}>
                  <TableCell>{t(`channels.names.${channel}`)}</TableCell>
                  <TableCell>
                    <Badge variant={VARIANTS[status]}>{t(`channels.statuses.${status}`)}</Badge>
                    {row?.connection ? <span className="ms-ds-2 text-sm text-text-secondary">{t(`channels.connections.${row.connection}`)}</span> : null}
                  </TableCell>
                  <TableCell>
                    <span dir="ltr">{row?.sender ?? ''}</span>
                  </TableCell>
                  <TableCell>
                    <span dir="ltr">{row?.credentials_hint ?? ''}</span>
                  </TableCell>
                  <TableCell>
                    {row?.last_error ? (
                      <span className="text-sm text-danger">
                        {row.last_error} <span className="text-text-secondary">{when(row.last_error_at)}</span>
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <TableActions>
                      {canWrite && <Button data-row-details size="sm" variant="secondary" onClick={() => setEditing(channel)}>{t('channels.set_credentials')}</Button>}
                      {canVerify && row && row.credentials_hint && status !== 'platform_default' && status !== 'disabled' && (
                        <Button size="sm" variant="secondary" isLoading={busy === channel} onClick={() => void verify(channel)}>{t('channels.verify')}</Button>
                      )}
                      {canWrite && channel === 'whatsapp' && row?.connection === 'manual' && (
                        <Button size="sm" variant="secondary" isLoading={busy === channel} onClick={() => void showWebhook(channel)}>{t('channels.webhook')}</Button>
                      )}
                      {canWrite && status !== 'disabled' && <Button size="sm" variant="secondary" onClick={() => setPending({ channel, kind: 'disable' })}>{t('channels.disable')}</Button>}
                      {canWrite && (
                        <Button size="sm" variant="secondary" onClick={() => setPending({ channel, kind: status === 'platform_default' ? 'platform_off' : 'platform_on' })}>
                          {status === 'platform_default' ? t('channels.platform_off') : t('channels.platform_on')}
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

      {editing && (
        <ChannelCredentialsDialog
          open
          channel={editing}
          current={rows.find((r) => r.channel === editing)}
          onClose={() => setEditing(null)}
          onSave={async (input) => {
            const { webhook: address, ...saved } = await tenantsApi.saveChannel(tenantId, editing, input);
            replace(saved);
            toast.show({ variant: 'success', message: t('channels.saved') });
            if (address) setWebhook(address);
          }}
        />
      )}
      <ChannelWebhookDialog webhook={webhook} onClose={() => setWebhook(null)} />
      <ReasonDialog
        open={pending !== null}
        title={pending ? t(`channels.${pending.kind}_title`, { channel: t(`channels.names.${pending.channel}`) }) : ''}
        explain={pending ? t(`channels.${pending.kind}_explain`) : ''}
        confirmLabel={pending ? t(`channels.${pending.kind}_confirm`) : ''}
        danger={pending?.kind === 'disable'}
        onClose={() => setPending(null)}
        onConfirm={async (reason) => {
          if (!pending) return;
          const row =
            pending.kind === 'disable'
              ? await tenantsApi.disableChannel(tenantId, pending.channel, reason)
              : await tenantsApi.platformDefault(tenantId, pending.channel, pending.kind === 'platform_on', reason);
          replace(row);
          toast.show({ variant: 'success', message: t('channels.updated') });
        }}
      />
    </>
  );
}
