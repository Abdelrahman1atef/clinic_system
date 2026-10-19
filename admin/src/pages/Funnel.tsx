import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Input, PageHeader, Select, Skeleton, Table, TableBody, TableCard, TableCell, TableHead, TableHeaderCell, TableRow } from '@clinic/ui';
import * as funnelApi from '../api/demand';
import type { Funnel as FunnelData, FunnelQuery } from '../api/demand';
import { LEAD_SOURCES } from '../api/leads';
import { isApiError } from '../api/client';

const FIELDS = ['from', 'to', 'country', 'source', 'campaign', 'language'] as const;
type Draft = Record<(typeof FIELDS)[number], string>;

const draftOf = (params: URLSearchParams): Draft => Object.fromEntries(FIELDS.map((field) => [field, params.get(field) ?? ''])) as Draft;

const queryOf = (params: URLSearchParams): FunnelQuery => {
  const day = (value: string | null) => (value ? new Date(`${value}T00:00:00Z`).toISOString() : undefined);
  return {
    from: day(params.get('from')),
    to: day(params.get('to')),
    country: params.get('country') ?? undefined,
    source: (params.get('source') ?? '') as FunnelQuery['source'],
    campaign: params.get('campaign') ?? undefined,
    language: (params.get('language') ?? '') as FunnelQuery['language'],
  };
};

/**
 * 028 US13 (contracts/ui.md *Funnel*, FR-062): the steps from a new lead to an activated clinic with the count and the
 * conversion from the step before, the step with the biggest drop highlighted, and the filters kept in the address.
 */
export default function Funnel() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const key = params.toString();
  const [draft, setDraft] = useState<Draft>(draftOf(params));
  const [data, setData] = useState<FunnelData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const number = new Intl.NumberFormat(i18n.language);
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 1 });

  const load = useCallback(async () => {
    try {
      setData(await funnelApi.funnel(queryOf(new URLSearchParams(key))));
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
    for (const field of FIELDS) if (draft[field]) out.set(field, field === 'country' ? draft[field].toUpperCase() : draft[field]);
    setParams(out);
  };

  const max = Math.max(1, ...(data?.steps.map((s) => s.count) ?? [1]));

  return (
    <>
      <PageHeader title={t('funnel.title')} subtitle={t('funnel.subtitle')} />
      <form onSubmit={apply} className="mb-ds-5 grid gap-ds-4 sm:grid-cols-2 lg:grid-cols-3" noValidate>
        <Input name="from" type="date" label={t('funnel.from')} value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
        <Input name="to" type="date" label={t('funnel.to')} value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
        <Input name="country" label={t('demand.country')} hint={t('demand.country_hint')} maxLength={2} value={draft.country} onChange={(e) => setDraft({ ...draft, country: e.target.value })} />
        <Select
          name="source"
          label={t('leads.source')}
          placeholder={t('leads.all')}
          value={draft.source}
          options={LEAD_SOURCES.map((value) => ({ value, label: t(`leads.sources.${value}`) }))}
          onChange={(e) => setDraft({ ...draft, source: e.target.value })}
        />
        <Input name="campaign" label={t('funnel.campaign')} value={draft.campaign} onChange={(e) => setDraft({ ...draft, campaign: e.target.value })} />
        <Select
          name="language"
          label={t('funnel.language')}
          placeholder={t('leads.all')}
          value={draft.language}
          options={[{ value: 'ar', label: t('funnel.languages.ar') }, { value: 'en', label: t('funnel.languages.en') }]}
          onChange={(e) => setDraft({ ...draft, language: e.target.value })}
        />
        <div className="flex items-end gap-ds-2">
          <Button type="submit">{t('tenants.apply')}</Button>
          <Button type="button" variant="secondary" disabled={!key} onClick={() => { setDraft(draftOf(new URLSearchParams())); setParams(new URLSearchParams()); }}>
            {t('tenants.reset')}
          </Button>
        </div>
      </form>
      {error && (
        <Alert variant="error" className="mb-ds-4">
          {error}
        </Alert>
      )}
      {data?.biggest_drop && (
        <Alert variant="warning" className="mb-ds-4">
          <span data-testid="biggest-drop">
            {t('funnel.biggest_drop', { from: t(`funnel.steps.${data.biggest_drop.from}`), to: t(`funnel.steps.${data.biggest_drop.to}`), lost: number.format(data.biggest_drop.lost) })}
          </span>
        </Alert>
      )}
      <TableCard title={t('funnel.steps_title')}>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('funnel.step')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('funnel.count')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('funnel.conversion')}</TableHeaderCell>
              <TableHeaderCell>
                <span className="sr-only">{t('funnel.share')}</span>
              </TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data === null && !error && (
              <TableRow>
                <TableCell colSpan={4}>
                  <Skeleton className="h-6 w-full" />
                </TableCell>
              </TableRow>
            )}
            {data?.steps.map((step) => {
              const drop = data.biggest_drop?.to === step.key;
              return (
                <TableRow key={step.key} data-testid={`step-${step.key}`} className={drop ? 'bg-warning-bg' : undefined}>
                  <TableCell>
                    {t(`funnel.steps.${step.key}`)} {drop && <Badge variant="warning">{t('funnel.drop')}</Badge>}
                  </TableCell>
                  <TableCell align="end">{number.format(step.count)}</TableCell>
                  <TableCell align="end">{step.conversion === null ? '—' : percent.format(step.conversion)}</TableCell>
                  <TableCell>
                    <div className="h-2 w-40 rounded-full bg-table-header" aria-hidden="true">
                      <div className="h-2 rounded-full bg-primary" style={{ width: `${Math.round((step.count / max) * 100)}%` }} />
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableCard>
      <p className="mt-ds-3 text-sm text-text-faint">{t('funnel.note')}</p>

      {/* 031 (§26 G12, G20, G23): the public site before anyone is a lead, and how fast a new clinic books. */}
      {data?.visitor_steps && (
        <TableCard title={t('funnel.visitors_title')} className="mt-ds-6">
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('funnel.step')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('funnel.sessions')}</TableHeaderCell>
                <TableHeaderCell>
                  <span className="sr-only">{t('funnel.share')}</span>
                </TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.visitor_steps.map((row) => {
                const top = Math.max(1, ...(data.visitor_steps ?? []).map((s) => s.sessions));
                return (
                  <TableRow key={row.step} data-testid={`visitor-${row.step}`}>
                    <TableCell>{t(`funnel.visitor_steps.${row.step}`)}</TableCell>
                    <TableCell align="end">{number.format(row.sessions)}</TableCell>
                    <TableCell>
                      <div className="h-2 w-40 rounded-full bg-table-header" aria-hidden="true">
                        <div className="h-2 rounded-full bg-primary" style={{ width: `${Math.round((row.sessions / top) * 100)}%` }} />
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableCard>
      )}
      {data && data.minutes_to_first_appointment !== undefined && (
        <p className="mt-ds-3 text-md text-text" data-testid="minutes-to-first-appointment">
          {data.minutes_to_first_appointment === null
            ? t('funnel.first_appointment_none')
            : t('funnel.first_appointment_minutes', { minutes: number.format(data.minutes_to_first_appointment) })}
        </p>
      )}
      <p className="mt-ds-2 text-sm text-text-faint">{t('funnel.visitors_note')}</p>
    </>
  );
}
