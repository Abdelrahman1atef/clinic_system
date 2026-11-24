import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Inbox, Minus } from 'lucide-react';
import {
  Alert, Badge, Button, Input, Modal, PageHeader, Select, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, useToast,
} from '@clinic/ui';
import * as demandApi from '../api/demand';
import type { Demand, DemandRow, FreeTextRequest } from '../api/demand';
import * as registryApi from '../api/registry';
import type { Specialty } from '../api/registry';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { dateLocale } from '@clinic/ui/date-locale';

const TREND_ICON = { up: ArrowUp, down: ArrowDown, flat: Minus } as const;

/**
 * 028 US13 (contracts/ui.md *Demand*, FR-060, FR-061): the table of specialties ranked by score, with "not rated" markers for
 * factors the score counted as zero; a row opens the leads behind it (1 click); free-text requests are listed below with
 * *Map to specialty* (2 clicks). Filters (period start, country) live in the address.
 */
export default function Demand() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const key = params.toString();
  const [draft, setDraft] = useState({ from: params.get('from') ?? '', country: params.get('country') ?? '' });
  const [data, setData] = useState<Demand | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<FreeTextRequest | null>(null);
  const number = new Intl.NumberFormat(i18n.language);

  const load = useCallback(async () => {
    const current = new URLSearchParams(key);
    try {
      setData(await demandApi.demand({ from: current.get('from') ? new Date(`${current.get('from')}T00:00:00Z`).toISOString() : undefined, country: current.get('country') ?? undefined }));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [key, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const apply = (event: FormEvent) => {
    event.preventDefault();
    const out = new URLSearchParams();
    if (draft.from) out.set('from', draft.from);
    if (draft.country) out.set('country', draft.country.toUpperCase());
    setParams(out);
  };

  const name = (s: { name: string; name_ar: string }) => (i18n.language === 'ar' ? s.name_ar : s.name);
  const when = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language));

  return (
    <>
      <PageHeader title={t('demand.title')} subtitle={t('demand.subtitle')} />
      <form onSubmit={apply} className="mb-ds-5 grid grid-cols-1 gap-ds-4 sm:grid-cols-3" noValidate>
        <Input name="from" type="date" label={t('demand.from')} hint={t('demand.from_hint')} value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
        <Input name="country" label={t('demand.country')} hint={t('demand.country_hint')} maxLength={2} value={draft.country} onChange={(e) => setDraft({ ...draft, country: e.target.value })} />
        <div className="flex items-end gap-ds-2">
          <Button type="submit">{t('tenants.apply')}</Button>
          <Button type="button" variant="secondary" disabled={!key} onClick={() => { setDraft({ from: '', country: '' }); setParams(new URLSearchParams()); }}>
            {t('tenants.reset')}
          </Button>
        </div>
      </form>
      {error && (
        <Alert variant="error" className="mb-ds-4">
          {error}
        </Alert>
      )}
      <TableCard title={t('demand.specialties')}>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('demand.specialty')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('demand.requests_30d')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('demand.requests_total')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('demand.qualified')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('demand.design_partners')}</TableHeaderCell>
              <TableHeaderCell>{t('demand.countries')}</TableHeaderCell>
              <TableHeaderCell>{t('demand.trend')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('demand.score')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data === null && !error && (
              <TableRow>
                <TableCell colSpan={8}>
                  <Skeleton className="h-6 w-full" />
                </TableCell>
              </TableRow>
            )}
            {data?.specialties.length === 0 && <TableEmpty colSpan={8} message={t('demand.empty')} icon={<Inbox />} />}
            {data?.specialties.map((row: DemandRow) => {
              const Trend = TREND_ICON[row.trend.direction];
              return (
                <TableRow openOnClick key={row.specialty.id} data-testid={`demand-${row.specialty.slug}`}>
                  <TableCell>
                    <Link data-row-details to={`/leads?specialty=${row.specialty.id}`} className="font-medium text-primary hover:underline">
                      {name(row.specialty)}
                    </Link>
                    <div className="text-sm text-text-faint">{t(`registry.statuses.${row.specialty.status}`)}</div>
                  </TableCell>
                  <TableCell align="end">{number.format(row.requests_30d)}</TableCell>
                  <TableCell align="end">{number.format(row.requests_total)}</TableCell>
                  <TableCell align="end">{number.format(row.qualified)}</TableCell>
                  <TableCell align="end">{number.format(row.design_partners)}</TableCell>
                  <TableCell>
                    <span dir="ltr">{row.countries.join(', ') || '—'}</span>
                  </TableCell>
                  <TableCell>
                    <span className="inline-flex items-center gap-ds-1" aria-label={t(`demand.trends.${row.trend.direction}`)}>
                      <Trend className="h-4 w-4" aria-hidden="true" />
                      <span dir="ltr" className="text-sm text-text-secondary">{row.trend.last_30} / {row.trend.previous_30}</span>
                    </span>
                  </TableCell>
                  <TableCell align="end">
                    <span className="font-medium">{number.format(row.score)}</span>
                    {row.unrated.length > 0 && (
                      <div className="mt-ds-1 flex flex-wrap justify-end gap-ds-1">
                        {row.unrated.map((factor) => (
                          <Badge key={factor} variant="neutral">
                            {t('demand.not_rated', { factor: t(`demand.factors.${factor}`) })}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableCard>

      <div className="mt-ds-7">
        <TableCard title={t('demand.free_text')}>
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('demand.request')}</TableHeaderCell>
                <TableHeaderCell>{t('demand.country')}</TableHeaderCell>
                <TableHeaderCell>{t('demand.received')}</TableHeaderCell>
                <TableHeaderCell>
                  <span className="sr-only">{t('demand.actions')}</span>
                </TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data?.free_text_requests.length === 0 && <TableEmpty colSpan={4} message={t('demand.free_text_empty')} icon={<Inbox />} />}
              {data?.free_text_requests.map((request) => (
                <TableRow openOnClick key={request.id} data-testid={`free-${request.id}`}>
                  <TableCell>
                    <Link data-row-details to={`/leads/${request.lead_id}`} className="text-primary hover:underline">
                      {request.free_text}
                    </Link>
                  </TableCell>
                  <TableCell>{request.country ?? '—'}</TableCell>
                  <TableCell className="whitespace-nowrap text-text-secondary">{when(request.created_at)}</TableCell>
                  <TableCell align="end">
                    {can('leads:write') && (
                      <Button size="sm" variant="secondary" onClick={() => setMapping(request)}>
                        {t('demand.map')}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      </div>

      <MapDialog
        request={mapping}
        onClose={() => setMapping(null)}
        onMapped={() => {
          setMapping(null);
          toast.show({ variant: 'success', message: t('demand.mapped') });
          void load();
        }}
      />
    </>
  );
}

function MapDialog({ request, onClose, onMapped }: { request: FreeTextRequest | null; onClose: () => void; onMapped: () => void }) {
  const { t, i18n } = useTranslation();
  const [specialties, setSpecialties] = useState<Specialty[]>([]);
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!request) return;
    setChoice('');
    setError(null);
    registryApi.specialties().then(setSpecialties).catch(() => setSpecialties([]));
  }, [request]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!request) return;
    if (!choice) return setError(t('demand.choose_specialty'));
    setBusy(true);
    setError(null);
    try {
      await demandApi.mapRequest(request.id, choice);
      onMapped();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={request !== null}
      onClose={onClose}
      title={t('demand.map_title')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="map-request-form" isLoading={busy}>
            {t('demand.map')}
          </Button>
        </>
      }
    >
      <form id="map-request-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        <p className="text-md text-text-secondary">{t('demand.map_explain', { text: request?.free_text ?? '' })}</p>
        {error && <Alert variant="error">{error}</Alert>}
        <Select
          name="specialty_id"
          label={t('demand.specialty')}
          placeholder={t('demand.choose_specialty')}
          value={choice}
          options={specialties.map((s) => ({ value: s.id, label: i18n.language === 'ar' ? s.name_ar : s.name }))}
          onChange={(e) => setChoice(e.target.value)}
        />
      </form>
    </Modal>
  );
}
