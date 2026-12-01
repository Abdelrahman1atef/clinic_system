import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CalendarCheck, CalendarPlus, MessageSquare } from 'lucide-react';
import { followUpsApi, type FollowUpQuery, type FollowUpRow } from '../api/follow-ups';
import * as providersApi from '../api/providers';
import { isApiError } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';
import { localToday, dateLocale } from '../utils/date';
import { SendMessageDialog } from '../components/messages/SendMessageDialog';
import {
  Alert, Badge, Button, Chip, EmptyState, FilterBar, FilterBarItem, PageHeader, Pagination, Select, Skeleton, Table, TableActions, TableBody, TableCard,
  TableCell, TableHead, TableHeaderCell, TableRow,
} from '../components/ui';

const TAKE = 20;
const COLUMNS = 6;

/**
 * contracts/ui.md §6 (MVP v1.15 §9 rule 19) — the follow-up list: completed visits whose follow-up was requested,
 * with their booking state and *Book follow-up*. It shows no visit link and no clinical content; the booking reuses
 * the hand-off the visit page uses, so a follow-up is booked in three clicks (SC-003).
 */
export default function FollowUps() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { can, canFully } = usePermissions();
  // An own-records grant (the Doctor) lists only the user's own rows: no provider filter to offer.
  const allProviders = canFully('follow_ups', 'read');
  const canBook = can('appointments', 'create');
  const canOpenPatient = can('patients', 'read');
  // 023 US1 (contracts/ui.md *Entry points*): a follow-up message to a patient who has not booked yet.
  const canMessage = can('messages', 'send');
  const [messaging, setMessaging] = useState<FollowUpRow | null>(null);
  const today = localToday();

  const [items, setItems] = useState<FollowUpRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [providerId, setProviderId] = useState('');
  const [notBooked, setNotBooked] = useState(false);
  const [older, setOlder] = useState(false);
  const [providers, setProviders] = useState<providersApi.Provider[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const query: FollowUpQuery = { skip: (page - 1) * TAKE, take: TAKE };
    if (providerId) query.provider_id = providerId;
    if (notBooked) query.not_booked = true;
    if (older) query.older = true;
    try {
      const res = await followUpsApi.list(query);
      setItems(res.items);
      setTotal(res.total);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : i18n.t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
    // Not keyed on the language: switching it must not reload the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, providerId, notBooked, older]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!allProviders) return;
    providersApi.list().then(setProviders).catch(() => setProviders([]));
  }, [allProviders]);

  const dateFmt = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString(dateLocale(i18n.language), { timeZone: 'UTC', dateStyle: 'medium' });
  // 038 (MVP v1.34 §27.3 DM7): a biopsy row's line arrives as `#<lesion> · <method> · <state>`, worded here.
  const biopsyNote = (note: string | null) => {
    const [number = '', method = '', state = ''] = (note ?? '').split(' · ');
    return t('follow_ups.biopsy_note', { number: number.replace('#', ''), method: t(`derm.methods.${method}`), state: t(`follow_ups.biopsy_states.${state}`) });
  };
  const patientName = (row: FollowUpRow) =>
    i18n.language === 'ar' && row.patient.first_name_ar ? `${row.patient.first_name_ar} ${row.patient.last_name_ar ?? ''}`.trim() : `${row.patient.first_name} ${row.patient.last_name}`;

  /** MVP §21 case 14: a follow-up date that has passed, or is missing, opens the booking on today. */
  const book = (row: FollowUpRow) => {
    const date = row.follow_up_date && row.follow_up_date >= today ? row.follow_up_date : today;
    navigate('/appointments', { state: { bookPatient: row.patient, date, providerId: row.provider.id, type: 'follow_up' } });
  };

  const pageCount = Math.max(1, Math.ceil(total / TAKE));

  return (
    <div>
      <PageHeader title={t('follow_ups.title')} subtitle={t('follow_ups.description')} icon={<CalendarCheck />} />

      {error && (
        <Alert variant="error" className="mb-ds-5">
          <div className="flex flex-wrap items-center justify-between gap-ds-2">
            <span>{t('follow_ups.load_failed')} — {error}</span>
            <Button size="sm" variant="secondary" onClick={() => void load()}>{t('follow_ups.retry')}</Button>
          </div>
        </Alert>
      )}

      <FilterBar>
        {allProviders && (
          <FilterBarItem>
            <Select
              name="provider_id"
              aria-label={t('follow_ups.filters.provider')}
              value={providerId}
              onChange={(e) => {
                setPage(1);
                setProviderId(e.target.value);
              }}
              options={[{ value: '', label: t('follow_ups.filters.all_providers') }, ...providers.map((p) => ({ value: p.id, label: providersApi.providerName(p, i18n.language) }))]}
            />
          </FilterBarItem>
        )}
        <div className="flex flex-wrap items-center gap-ds-2 pb-[6px]">
          <Chip
            pressed={notBooked}
            onClick={() => {
              setPage(1);
              setNotBooked((on) => !on);
            }}
          >
            {t('follow_ups.filters.not_booked')}
          </Chip>
          <Chip
            pressed={older}
            onClick={() => {
              setPage(1);
              setOlder((on) => !on);
            }}
          >
            {t('follow_ups.filters.older')}
          </Chip>
        </div>
      </FilterBar>

      <TableCard>
        <Table rowOffset={(page - 1) * TAKE}>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('follow_ups.columns.patient')}</TableHeaderCell>
              <TableHeaderCell>{t('follow_ups.columns.provider')}</TableHeaderCell>
              <TableHeaderCell>{t('follow_ups.columns.date')}</TableHeaderCell>
              <TableHeaderCell>{t('follow_ups.columns.note')}</TableHeaderCell>
              <TableHeaderCell>{t('follow_ups.columns.booking')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('common.actions')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={COLUMNS}>
                  <span className="sr-only">{t('common.loading')}</span>
                  <div className="flex flex-col gap-ds-2 py-ds-2" aria-hidden="true"><Skeleton /><Skeleton /><Skeleton /></div>
                </TableCell>
              </TableRow>
            ) : items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={COLUMNS}>
                  {!error && <EmptyState icon={<CalendarCheck />} title={t('follow_ups.empty')} className="py-ds-6" />}
                </TableCell>
              </TableRow>
            ) : (
              items.map((row) => {
                const name = patientName(row);
                return (
                  <TableRow openOnClick key={`${row.kind}:${row.id}`}>
                    <TableCell>
                      <div className="min-w-0">
                        {canOpenPatient ? (
                          <Link data-row-details to={`/patients/${row.patient.id}`} className="font-medium text-primary underline-offset-2 hover:underline">{name}</Link>
                        ) : (
                          <span className="font-medium text-text">{name}</span>
                        )}
                        <div className="flex flex-wrap gap-x-ds-2 text-[12px] text-text-secondary">
                          <span dir="ltr" className="tabular-nums">{row.patient.patient_number}</span>
                          <span dir="ltr" className="tabular-nums">{row.patient.phone}</span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>{row.provider.first_name} {row.provider.last_name}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-ds-2">
                        {row.follow_up_date ? <span dir="ltr">{dateFmt(row.follow_up_date)}</span> : <span className="text-text-secondary">{t('follow_ups.no_date')}</span>}
                        {row.overdue && <Badge variant="danger">{t('follow_ups.overdue')}</Badge>}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[280px]">
                      {row.kind === 'biopsy' ? (
                        <p className="line-clamp-2 break-words">{biopsyNote(row.follow_up_notes)}</p>
                      ) : (
                        row.follow_up_notes && <p className="line-clamp-2 break-words" title={row.follow_up_notes}>{row.follow_up_notes}</p>
                      )}
                    </TableCell>
                    <TableCell>
                      {row.kind === 'biopsy' ? (
                        <Link to={`/patients/${row.patient.id}?tab=skin`} className="text-primary underline-offset-2 hover:underline">{t('follow_ups.open_skin')}</Link>
                      ) : row.booking ? (
                        <div className="flex flex-wrap items-center gap-ds-2">
                          <Badge variant="success">{t('follow_ups.booked')}</Badge>
                          <span className="text-[12px] text-text-secondary">{t('follow_ups.booked_on', { date: dateFmt(row.booking.date) })}</span>
                        </div>
                      ) : (
                        <Badge variant="neutral">{t('follow_ups.not_booked')}</Badge>
                      )}
                    </TableCell>
                    <TableCell align="end">
                      {(canBook || canMessage) && !row.booking && row.kind !== 'biopsy' && (
                        <TableActions>
                          {canBook && (
                            <Button size="sm" variant="secondary" aria-label={`${t('follow_ups.book')}: ${name}`} onClick={() => book(row)}>
                              <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                              {t('follow_ups.book')}
                            </Button>
                          )}
                          {canMessage && (
                            <Button size="sm" variant="ghost" aria-label={`${t('messages.send_follow_up')}: ${name}`} onClick={() => setMessaging(row)}>
                              <MessageSquare className="h-4 w-4" aria-hidden="true" />
                              {t('messages.send_follow_up')}
                            </Button>
                          )}
                        </TableActions>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
        <Pagination page={page} pageCount={pageCount} onChange={setPage} />
      </TableCard>

      {/* A visit's follow-up: its date and doctor fill the text (a recall row carries no visit). */}
      {canMessage && messaging && (
        <SendMessageDialog
          open
          patient={{ id: messaging.patient.id, name: patientName(messaging) }}
          presetType="follow_up"
          related={messaging.kind === 'follow_up' ? { type: 'encounter', id: messaging.id } : null}
          contextLabel={t('messages.context.follow_up', { doctor: `${messaging.provider.first_name} ${messaging.provider.last_name}` })}
          onClose={() => setMessaging(null)}
        />
      )}
    </div>
  );
}
