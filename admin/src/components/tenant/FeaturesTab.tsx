import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Skeleton, Table, TableBody, TableCard, TableCell, TableHead, TableHeaderCell, TableRow } from '@clinic/ui';
import * as tenantsApi from '../../api/tenants';
import type { FeatureRow } from '../../api/tenants';
import { isApiError } from '../../api/client';

type State = 'on' | 'read_only' | 'off';
const VARIANT: Record<State, 'success' | 'warning' | 'secondary'> = { on: 'success', read_only: 'warning', off: 'secondary' };

const stateOf = (row: FeatureRow): State => (row.entitled ? 'on' : row.read_only ? 'read_only' : 'off');

/**
 * The clinic's modules and what decides each one (contracts/ui.md *Features*, MVP v1.23 §25 P32): the state — on,
 * read-only (a record module the plan leaves out) or off — and a chip per source: plan, override, specialty, global flag.
 * Read only; no patient data.
 */
export default function FeaturesTab({ tenantId }: { tenantId: string }) {
  const { t, i18n } = useTranslation();
  const [rows, setRows] = useState<FeatureRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    tenantsApi
      .features(tenantId)
      .then((data) => !cancelled && setRows(data))
      .catch((err: unknown) => !cancelled && setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' })));
    return () => {
      cancelled = true;
    };
  }, [tenantId, t]);

  const until = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(i18n.language) : '');

  if (error) return <Alert variant="error">{error}</Alert>;
  if (!rows) return <Skeleton variant="block" className="h-64" />;

  return (
    <TableCard title={t('features.title')}>
      <Table>
        <TableHead>
          <TableRow>
            <TableHeaderCell>{t('features.module')}</TableHeaderCell>
            <TableHeaderCell>{t('features.kind')}</TableHeaderCell>
            <TableHeaderCell>{t('features.state')}</TableHeaderCell>
            <TableHeaderCell>{t('features.sources')}</TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => {
            const state = stateOf(row);
            const s = row.sources;
            return (
              <TableRow key={row.key} data-testid={`feature-${row.key}`}>
                <TableCell>
                  <div>{t(`modules.${row.key}.name`, { defaultValue: row.key })}</div>
                  <span dir="ltr" className="text-sm text-text-secondary">{row.key}</span>
                </TableCell>
                <TableCell>{t(`features.kinds.${row.kind}`)}</TableCell>
                <TableCell>
                  <Badge variant={VARIANT[state]}>{t(`features.states.${state}`)}</Badge>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-ds-2">
                    {s.essential && <Badge variant="info">{t('features.source.essential')}</Badge>}
                    {!s.essential && <Badge variant={s.plan ? 'success' : 'secondary'}>{t(s.plan ? 'features.source.plan_in' : 'features.source.plan_out')}</Badge>}
                    {s.override && (
                      <Badge variant={s.override === 'on' ? 'success' : 'danger'}>
                        {t(s.override === 'on' ? 'features.source.override_on' : 'features.source.override_off', { date: until(s.override_ends_at) })}
                      </Badge>
                    )}
                    {!s.essential && !s.specialty && <Badge variant="warning">{t('features.source.specialty_missing')}</Badge>}
                    {s.flag === false && <Badge variant="danger">{t('features.source.flag_off')}</Badge>}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableCard>
  );
}
