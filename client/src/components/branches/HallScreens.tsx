import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, ExternalLink, MonitorPlay, Trash2 } from 'lucide-react';
import * as branchesApi from '../../api/branches';
import { isApiError } from '../../api/client';
import { dateLocale } from '../../utils/date';
import { Alert, Button, EmptyState, Input, useToast } from '../ui';

export interface HallScreensProps {
  branchId: string;
}

/**
 * 044 (MVP v1.42 §8 rule 26; audit 2026-10-25 TEN-01): the branch's waiting-hall screens. *Add screen* makes a link that the
 * TV opens without any staff sign-in — it shows the calls and nothing else — and the link is shown only once (copy it now).
 * *Remove* stops that TV at its next poll. Owner and Admin (Branches Write), with the call mode.
 */
export function HallScreens({ branchId }: HallScreensProps) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [screens, setScreens] = useState<branchesApi.HallScreen[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<branchesApi.NewHallScreen | null>(null);

  const load = useCallback(async () => {
    try {
      setScreens((await branchesApi.listDisplays(branchId)).filter((s) => !s.revoked_at));
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    }
  }, [branchId, t, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const screen = await branchesApi.addDisplay(branchId, name.trim());
      setCreated(screen);
      setName('');
      await load();
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (screen: branchesApi.HallScreen) => {
    setBusy(true);
    try {
      await branchesApi.removeDisplay(branchId, screen.id);
      if (created?.id === screen.id) setCreated(null);
      toast.show({ variant: 'success', message: t('branch_settings.calls.screens.removed', { name: screen.name }) });
      await load();
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setBusy(false);
    }
  };

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.show({ variant: 'success', message: t('branch_settings.calls.screens.copied') });
    } catch {
      toast.show({ variant: 'error', message: t('branch_settings.calls.screens.copy_failed') });
    }
  };

  const day = (iso: string) => new Date(iso).toLocaleString(dateLocale(i18n.language), { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <section className="mt-ds-4 border-t border-border pt-ds-4" aria-label={t('branch_settings.calls.screens.title')}>
      <h3 className="mb-ds-1 flex items-center gap-ds-2 text-md font-semibold text-text">
        <MonitorPlay className="h-4 w-4" aria-hidden="true" />
        {t('branch_settings.calls.screens.title')}
      </h3>
      <p className="mb-ds-3 text-sm text-text-secondary">{t('branch_settings.calls.screens.intro')}</p>

      {created && (
        <Alert variant="success" className="mb-ds-3">
          <p className="font-semibold">{t('branch_settings.calls.screens.created', { name: created.name })}</p>
          <p className="mb-ds-2 text-sm">{t('branch_settings.calls.screens.once')}</p>
          <Input name="hall_screen_link" aria-label={t('branch_settings.calls.screens.link_for', { name: created.name })} value={created.url} readOnly dir="ltr" />
          <div className="mt-ds-2 flex flex-wrap gap-ds-2">
            <Button size="sm" variant="secondary" onClick={() => void copy(created.url)}>
              <Copy className="h-4 w-4" aria-hidden="true" />
              {t('branch_settings.calls.screens.copy')}
            </Button>
            <a href={created.url} target="_blank" rel="noopener" className="inline-flex items-center gap-ds-1 text-sm font-semibold text-primary hover:underline">
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              {t('branch_settings.calls.screens.open_here')}
            </a>
          </div>
        </Alert>
      )}

      {screens && screens.length === 0 ? (
        <EmptyState title={t('branch_settings.calls.screens.none')} className="py-ds-3" />
      ) : (
        <ul className="mb-ds-3 space-y-ds-2">
          {(screens ?? []).map((screen) => (
            <li key={screen.id} className="flex flex-wrap items-center justify-between gap-ds-2 rounded-md border border-border p-ds-3">
              <div className="min-w-0">
                <p className="font-medium text-text" dir="auto">{screen.name}</p>
                <p className="text-sm text-text-secondary">
                  {screen.last_seen_at ? t('branch_settings.calls.screens.seen', { when: day(screen.last_seen_at) }) : t('branch_settings.calls.screens.never_seen')}
                </p>
              </div>
              <Button size="sm" variant="ghost" disabled={busy} aria-label={t('branch_settings.calls.screens.remove_named', { name: screen.name })} onClick={() => void remove(screen)}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                {t('branch_settings.calls.screens.remove')}
              </Button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="flex flex-wrap items-end gap-ds-2">
        <div className="min-w-0 flex-1">
          <Input name="hall_screen_name" label={t('branch_settings.calls.screens.name')} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <Button type="submit" isLoading={busy} disabled={!name.trim()}>
          {t('branch_settings.calls.screens.add')}
        </Button>
      </form>
    </section>
  );
}

export default HallScreens;
