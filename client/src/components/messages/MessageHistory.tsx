import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Inbox, Megaphone, RotateCcw } from 'lucide-react';
import * as messagesApi from '../../api/messages';
import { isApiError } from '../../api/client';
import { useFormatTime } from '../../utils/time';
import { namePair } from '../../utils/names';
import { usePermissions } from '../../hooks/usePermissions';
import { hubPath } from '../patients/hub/hubTabs';
import {
  Alert, Badge, Button, Chip, Pagination, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow,
} from '../ui';
import { CHANNEL_ICONS, STATUS_VARIANTS, channelLabelKey, isResendable, reasonOf, statusLabelKey } from './channels';
import { useMessagesRefresh } from './messages-refresh';
import { useResendMessage } from './useResendMessage';
import { dateLocale } from '../../utils/date';

const TAKE = 10;

const pad = (n: number) => String(n).padStart(2, '0');

export interface MessageTableProps {
  items: messagesApi.Message[];
  emptyMessage: string;
  /** The branch log (*Messages* page): a patient column linking to the patient's *Messages* tab. */
  showPatient?: boolean;
  rowOffset?: number;
  /** *Resend* on failed and skipped rows (Messages Send). */
  onResend?: (message: messagesApi.Message) => void;
  resending?: string | null;
}

/**
 * 023 contracts/ui.md *MessageHistory* — the rows: date, channel, type, template, sender (or *Automatic*), recipient,
 * status with the skip / failure reason, and the text behind *Show text* (a doctor's payment message says it is
 * hidden instead). The *Messages* page reuses it with the patient column and *Resend*. 024 (FR-022, FR-033): a campaign
 * message carries a *Campaign: <name>* chip (opening the campaign for Segmentation Read holders) and never *Resend*.
 */
export function MessageTable({ items, emptyMessage, showPatient = false, rowOffset = 0, onResend, resending = null }: MessageTableProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const canOpenCampaign = can('segmentation', 'read');
  const fmt = useFormatTime();
  const [open, setOpen] = useState<string | null>(null);
  const locale = dateLocale(i18n.language);
  const columns = 8 + (showPatient ? 1 : 0);

  const when = (iso: string) => {
    const d = new Date(iso);
    return `${d.toLocaleDateString(locale)} ${fmt(`${pad(d.getHours())}:${pad(d.getMinutes())}`)}`;
  };
  const person = (p: { name: string; name_ar: string | null }) => namePair(p.name, p.name_ar, i18n.language).primary;
  const reasonText = (m: messagesApi.Message) => {
    if (!m.error_message) return null;
    const reason = reasonOf(m.error_message);
    if (!reason) return m.error_message;
    return reason.detail ? `${t(reason.key)} — ${reason.detail}` : t(reason.key);
  };

  return (
    <Table rowOffset={rowOffset}>
      <TableHead>
        <TableRow>
          <TableHeaderCell>{t('messages.date')}</TableHeaderCell>
          {showPatient && <TableHeaderCell>{t('messages.patient')}</TableHeaderCell>}
          <TableHeaderCell>{t('messages.channel')}</TableHeaderCell>
          <TableHeaderCell>{t('messages.type')}</TableHeaderCell>
          <TableHeaderCell>{t('messages.template')}</TableHeaderCell>
          <TableHeaderCell>{t('messages.sent_by')}</TableHeaderCell>
          <TableHeaderCell>{t('messages.recipient')}</TableHeaderCell>
          <TableHeaderCell>{t('messages.status')}</TableHeaderCell>
          <TableHeaderCell align="end">{t('common.actions')}</TableHeaderCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {items.length === 0 ? (
          <TableEmpty message={emptyMessage} colSpan={columns} icon={<Inbox />} />
        ) : (
          items.map((m) => {
            const Icon = CHANNEL_ICONS[m.channel];
            const reason = reasonText(m);
            const expanded = open === m.id;
            return (
              <Fragment key={m.id}>
                <TableRow openOnClick data-testid={`message-${m.id}`}>
                  <TableCell className="whitespace-nowrap"><span dir="ltr" className="tabular-nums">{when(m.created_at)}</span></TableCell>
                  {showPatient && (
                    <TableCell>
                      <Link to={hubPath(m.patient.id, 'messages')} className="font-medium text-primary underline-offset-2 hover:underline">{person(m.patient)}</Link>
                      <span dir="ltr" className="block text-[12px] tabular-nums text-text-secondary">{m.patient.patient_number}</span>
                    </TableCell>
                  )}
                  <TableCell>
                    <span className="inline-flex items-center gap-ds-1 whitespace-nowrap">
                      <Icon className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                      {t(channelLabelKey(m.channel))}
                    </span>
                  </TableCell>
                  <TableCell>
                    {t(`messages.types.${m.template_type}`)}
                    {m.campaign && (
                      <span className="mt-ds-1 block">
                        {canOpenCampaign ? (
                          <Chip onClick={() => navigate(`/marketing/campaigns/${m.campaign?.id}`)}>
                            <Megaphone className="h-3 w-3" aria-hidden="true" />
                            {t('messages.campaign_chip', { name: m.campaign.name })}
                          </Chip>
                        ) : (
                          <Badge variant="neutral">{t('messages.campaign_chip', { name: m.campaign.name })}</Badge>
                        )}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>{m.template?.name ?? t('messages.free_text')}</TableCell>
                  <TableCell>{m.automatic ? <Badge variant="neutral">{t('messages.automatic')}</Badge> : m.sent_by ? person(m.sent_by) : '—'}</TableCell>
                  <TableCell><span dir="ltr" className="tabular-nums">{m.recipient}</span></TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANTS[m.status]} title={reason ?? undefined}>{t(statusLabelKey(m.status))}</Badge>
                    {reason && <span className="mt-ds-1 block max-w-[260px] text-[12px] text-text-secondary">{reason}</span>}
                    {m.status === 'failed' && m.attempts > 1 && <span className="block text-[12px] text-text-secondary">{t('messages.attempts', { value: m.attempts })}</span>}
                  </TableCell>
                  <TableCell align="end">
                    <TableActions>
                      {m.body_withheld ? (
                        <span className="text-sm text-text-secondary">{t('messages.body_withheld')}</span>
                      ) : (
                        <Button data-row-details size="sm" variant="ghost" aria-expanded={expanded} aria-controls={`message-text-${m.id}`} onClick={() => setOpen(expanded ? null : m.id)}>
                          {expanded ? t('messages.hide_text') : t('messages.show_text')}
                        </Button>
                      )}
                      {onResend && isResendable(m) && (
                        <Button size="sm" variant="secondary" isLoading={resending === m.id} onClick={() => onResend(m)}>
                          <RotateCcw className="h-4 w-4" aria-hidden="true" />
                          {t('messages.resend')}
                        </Button>
                      )}
                    </TableActions>
                  </TableCell>
                </TableRow>
                {expanded && !m.body_withheld && (
                  <TableRow>
                    <TableCell colSpan={columns} id={`message-text-${m.id}`} className="h-auto bg-table-header">
                      <div dir="auto" className="flex flex-col gap-ds-1 py-ds-2">
                        {m.subject && <p className="font-semibold">{m.subject}</p>}
                        <p className="whitespace-pre-line break-words">{m.body}</p>
                      </div>
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            );
          })
        )}
      </TableBody>
    </Table>
  );
}

export interface MessageHistoryProps {
  patientId: string;
}

/**
 * 023 US1 / US3 (contracts/ui.md *MessageHistory*, FR-024): the messages of one patient, newest first, paged — reloaded
 * on the `messages-changed` signal. A doctor reads the history of their own patients only: for another patient the
 * tab explains why it is empty. *Resend* on a failed or skipped row with Messages Send; the new message fires the
 * signal, so the history (and every other view of the patient's messages) reloads.
 */
export function MessageHistory({ patientId }: MessageHistoryProps) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const { version, bump } = useMessagesRefresh();
  const [page, setPage] = useState(1);
  // The new message is the newest: back to the first page.
  const onResent = useCallback(() => {
    setPage(1);
    bump();
  }, [bump]);
  const { resending, resend } = useResendMessage(onResent);
  const [result, setResult] = useState<{ key: string; data?: messagesApi.MessagePage; error?: string; notOwn?: boolean } | null>(null);
  const key = `${patientId}:${page}:${version}`;

  useEffect(() => {
    let cancelled = false;
    const at = `${patientId}:${page}:${version}`;
    messagesApi
      .forPatient(patientId, { skip: (page - 1) * TAKE, take: TAKE })
      .then((data) => {
        if (!cancelled) setResult({ key: at, data });
      })
      .catch((err: unknown) => {
        if (!cancelled) setResult({ key: at, error: isApiError(err) ? err.message : '', notOwn: isApiError(err) && err.status === 403 });
      });
    return () => {
      cancelled = true;
    };
  }, [patientId, page, version]);

  if (!result) {
    return (
      <div className="space-y-ds-2">
        <span className="sr-only">{t('common.loading')}</span>
        <Skeleton variant="block" />
      </div>
    );
  }
  if (result.notOwn) return <Alert variant="info">{t('messages.not_own_patient')}</Alert>;

  const data = result.data;
  const pageCount = data ? Math.max(1, Math.ceil(data.total / TAKE)) : 1;
  return (
    <div className="space-y-ds-3" aria-busy={result.key !== key || undefined}>
      {result.error !== undefined && <Alert variant="error">{result.error || t('errors.unexpected')}</Alert>}
      <TableCard footer={pageCount > 1 ? <Pagination page={page} pageCount={pageCount} onChange={setPage} /> : undefined}>
        <MessageTable
          items={data?.items ?? []}
          rowOffset={(page - 1) * TAKE}
          emptyMessage={t('messages.empty')}
          onResend={can('messages', 'send') ? (m) => void resend(m) : undefined}
          resending={resending}
        />
      </TableCard>
    </div>
  );
}

export default MessageHistory;
