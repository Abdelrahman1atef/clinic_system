import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import { Alert, Badge, Button, Card, Modal, Skeleton, useToast } from '../ui';
import { usePermissions } from '../../hooks/usePermissions';
import * as catalogApi from '../../api/clinical-catalog';
import * as textSuggestionsApi from '../../api/text-suggestions';
import { isApiError } from '../../api/client';

/**
 * #604 (docs/agents/content-packs.md): the entries where the installed version ships new content and the clinic had
 * already changed it. Nothing was overwritten to get here - the product only ever replaces content that is still
 * exactly what it shipped - so each one waits for the owner: use the new wording, or keep the clinic's own.
 *
 * Renders nothing when there is nothing to decide, so a clinic that never edited shipped content never sees it.
 */
type Pack = 'catalog' | 'suggestions';

interface Update {
  pack: Pack;
  seed_key: string;
  reason: 'edited' | 'unknown-base';
  yours: string;
  next: string;
}

const catalogLine = (content: { name_ar: string; name: string } | null) =>
  content ? [content.name_ar, content.name].filter(Boolean).join(' — ') : '';

const suggestionLine = (content: { title: string; body: string } | null) =>
  content ? `${content.title}: ${content.body}` : '';

export default function ContentUpdatesCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const { can } = usePermissions();
  const canCatalog = can('clinical_catalog', 'write');
  const canSuggestions = can('text_suggestions', 'write');

  const [rows, setRows] = useState<Update[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [applyingAll, setApplyingAll] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [catalog, suggestions] = await Promise.all([
        canCatalog ? catalogApi.contentUpdates() : Promise.resolve([]),
        canSuggestions ? textSuggestionsApi.contentUpdates() : Promise.resolve([]),
      ]);
      setRows([
        ...catalog.map((item) => ({
          pack: 'catalog' as const,
          seed_key: item.seed_key,
          reason: item.reason,
          yours: catalogLine(item.current),
          next: catalogLine(item.shipped),
        })),
        ...suggestions.map((item) => ({
          pack: 'suggestions' as const,
          seed_key: item.seed_key,
          reason: item.reason,
          yours: suggestionLine(item.current),
          next: suggestionLine(item.shipped),
        })),
      ]);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('content_updates.failed'));
    } finally {
      setLoading(false);
    }
  }, [canCatalog, canSuggestions, t]);

  useEffect(() => {
    if (canCatalog || canSuggestions) void load();
    else setLoading(false);
  }, [canCatalog, canSuggestions, load]);

  const decide = async (row: Update, decision: 'apply' | 'keep') => {
    setBusy(row.seed_key);
    try {
      const api = row.pack === 'catalog' ? catalogApi : textSuggestionsApi;
      if (decision === 'apply') await api.applyContentUpdate(row.seed_key);
      else await api.keepContentUpdate(row.seed_key);
      setRows((previous) => previous.filter((candidate) => !(candidate.pack === row.pack && candidate.seed_key === row.seed_key)));
      toast.show({ variant: 'success', message: t(decision === 'apply' ? 'content_updates.applied' : 'content_updates.kept') });
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('content_updates.failed') });
    } finally {
      setBusy(null);
    }
  };

  /** The bulk decision an existing clinic needs on the first version that ships corrections: the shipped text, everywhere. */
  const applyAll = async () => {
    setApplyingAll(true);
    const failed: Update[] = [];
    for (const row of rows) {
      const api = row.pack === 'catalog' ? catalogApi : textSuggestionsApi;
      try {
        await api.applyContentUpdate(row.seed_key);
      } catch {
        failed.push(row);
      }
    }
    setRows(failed);
    setApplyingAll(false);
    setConfirming(false);
    toast.show({
      variant: failed.length ? 'error' : 'success',
      message: failed.length ? t('content_updates.partly_failed', { count: failed.length }) : t('content_updates.applied_all', { count: rows.length }),
    });
  };

  if (!canCatalog && !canSuggestions) return null;
  if (loading) return <Skeleton />;
  if (error) return <Alert variant="error">{error}</Alert>;
  if (rows.length === 0) return null;

  return (
    <Card
      title={t('content_updates.title', { count: rows.length })}
      actions={
        <Button variant="secondary" size="sm" onClick={() => setConfirming(true)} disabled={applyingAll}>
          {t('content_updates.apply_all', { count: rows.length })}
        </Button>
      }
      className="mb-ds-5"
    >
      <p className="mb-ds-4 text-sm text-text-secondary">{t('content_updates.intro')}</p>
      <ul className="flex flex-col gap-ds-3">
        {rows.map((row) => (
          <li key={`${row.pack}:${row.seed_key}`} className="rounded-sm border border-border p-ds-3">
            <div className="mb-ds-2 flex flex-wrap items-center gap-ds-2">
              <Badge variant="info">
                <Sparkles aria-hidden className="me-ds-1 inline size-3" />
                {row.pack === 'catalog' ? t('content_updates.pack_catalog') : t('content_updates.pack_suggestions')}
              </Badge>
              <Badge variant="neutral">{row.reason === 'edited' ? t('content_updates.reason_edited') : t('content_updates.reason_unknown')}</Badge>
              <code className="text-xs text-text-secondary" dir="ltr">{row.seed_key}</code>
            </div>
            <dl className="grid gap-ds-3 sm:grid-cols-2">
              <div>
                <dt className="text-xs font-semibold uppercase text-text-secondary">{t('content_updates.yours')}</dt>
                <dd className="text-sm text-text">{row.yours || t('content_updates.empty_value')}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-text-secondary">{t('content_updates.new')}</dt>
                <dd className="text-sm text-text">{row.next || t('content_updates.empty_value')}</dd>
              </div>
            </dl>
            <div className="mt-ds-3 flex flex-wrap gap-ds-2">
              <Button size="sm" onClick={() => void decide(row, 'apply')} isLoading={busy === row.seed_key}>
                {t('content_updates.apply')}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => void decide(row, 'keep')} disabled={busy === row.seed_key}>
                {t('content_updates.keep')}
              </Button>
            </div>
          </li>
        ))}
      </ul>

      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t('content_updates.confirm_title')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={applyingAll}>
              {t('common.cancel')}
            </Button>
            <Button onClick={() => void applyAll()} isLoading={applyingAll}>
              {t('content_updates.apply_all', { count: rows.length })}
            </Button>
          </>
        }
      >
        <p className="text-sm text-text">{t('content_updates.confirm_body', { count: rows.length })}</p>
      </Modal>
    </Card>
  );
}
