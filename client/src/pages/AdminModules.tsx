import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SlidersHorizontal } from 'lucide-react';
import { PageHeader, Table, TableBody, TableCard, TableCell, TableHead, TableHeaderCell, TableRow, Toggle } from '../components/ui';
import * as entitlements from '../api/entitlements';
import { useAuth } from '../context/AuthContext';
import { isApiError } from '../api/client';
import { dateLocale } from '../utils/date';

/**
 * T139: the clinic's own control surface - what it runs, switched by the Owner, in one list.
 *
 * Two kinds of row and one list, because they answer one question: a specialty is what kind of clinic this is, a module is a capability it runs, and
 * switching a specialty off stops its modules without touching a record. The rows come from the server, which is also where the rule lives - the
 * essentials are not in the answer at all, so this screen cannot offer a switch that would leave the clinic without its patients, and the primary
 * specialty arrives marked unswitchable rather than being refused after the fact.
 */
export default function AdminModules() {
  const { t, i18n } = useTranslation();
  const { reloadSession } = useAuth();
  const [state, setState] = useState<entitlements.ControlState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setState(await entitlements.getControlState());
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('control.load_failed'));
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const apply = async (id: string, run: () => Promise<entitlements.ControlState>) => {
    setBusy(id);
    setError(null);
    try {
      setState(await run());
      // The switch is in the session, not only on this screen: without this the menu and `RequireFeature` keep the state from before it, and the
      // page a person just switched off keeps rendering while every request on it is refused.
      await reloadSession();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('control.save_failed'));
    } finally {
      setBusy(null);
    }
  };

  const arabic = i18n.language.toLowerCase().startsWith('ar');

  return (
    <div>
      <PageHeader title={t('control.title')} subtitle={t('control.subtitle')} icon={<SlidersHorizontal />} />
      {error && (
        <p role="alert" className="mb-ds-4 text-sm text-danger">
          {error}
        </p>
      )}
      {!state && !error && <p className="text-sm text-text-secondary">{t('control.loading')}</p>}
      {state && (
        <div className="space-y-ds-4">
          <TableCard title={t('control.specialties')}>
            <Table numbered={false}>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('control.name')}</TableHeaderCell>
                  <TableHeaderCell>{t('control.state')}</TableHeaderCell>
                  <TableHeaderCell>{t('control.set_by')}</TableHeaderCell>
                  <TableHeaderCell>{t('control.switch')}</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {state.specialties.map((row) => (
                  <TableRow key={row.slug}>
                    <TableCell>
                      {arabic && row.name_ar ? row.name_ar : row.name}
                      {row.is_primary && <span className="ms-ds-2 text-xs text-text-secondary">({t('control.primary')})</span>}
                    </TableCell>
                    <TableCell>{row.enabled ? t('control.on') : t('control.off')}</TableCell>
                    <TableCell>{row.set_by ? new Date(row.set_at).toLocaleDateString(dateLocale(i18n.language)) : t('control.not_switched')}</TableCell>
                    <TableCell>
                      {row.switchable ? (
                        <Toggle
                          checked={row.enabled}
                          disabled={busy === row.slug}
                          aria-label={arabic && row.name_ar ? row.name_ar : row.name}
                          onChange={(checked) => void apply(row.slug, () => entitlements.setSpecialty(row.slug, checked))}
                        />
                      ) : (
                        <span className="text-xs text-text-secondary">{t('control.primary_locked')}</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
          <TableCard title={t('control.modules')}>
            <Table numbered={false}>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('control.name')}</TableHeaderCell>
                  <TableHeaderCell>{t('control.state')}</TableHeaderCell>
                  <TableHeaderCell>{t('control.set_by')}</TableHeaderCell>
                  <TableHeaderCell>{t('control.switch')}</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {state.modules.map((row) => (
                  <TableRow key={row.key}>
                    <TableCell>{t(row.name_key)}</TableCell>
                    <TableCell>{row.enabled ? t('control.on') : t('control.off')}</TableCell>
                    <TableCell>{row.set_at ? new Date(row.set_at).toLocaleDateString(dateLocale(i18n.language)) : t('control.not_switched')}</TableCell>
                    <TableCell>
                      <Toggle
                        checked={row.enabled}
                        disabled={busy === row.key}
                        aria-label={t(row.name_key)}
                        onChange={(checked) => void apply(row.key, () => entitlements.setModule(row.key, checked))}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
        </div>
      )}
    </div>
  );
}
