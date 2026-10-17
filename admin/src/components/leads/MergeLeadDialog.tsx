import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Input, Modal, Select } from '@clinic/ui';
import * as leadsApi from '../../api/leads';
import type { LeadRow } from '../../api/leads';
import { isApiError } from '../../api/client';

/**
 * *Merge*: search for the other lead, choose it, and fold it into this one. This lead survives with every request, event and
 * the earliest attribution; the other keeps no personal data and points here.
 */
export default function MergeLeadDialog({ open, leadId, onClose, onMerged }: { open: boolean; leadId: string; onClose: () => void; onMerged: () => void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<LeadRow[]>([]);
  const [otherId, setOtherId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    setOtherId('');
    setError(null);
    const timer = setTimeout(() => {
      leadsApi
        .list({ q: q.trim() || undefined })
        .then((page) => setResults(page.items.filter((lead) => lead.id !== leadId && !lead.erased)))
        .catch(() => setResults([]));
    }, 300);
    return () => clearTimeout(timer);
  }, [open, q, leadId]);

  const label = (lead: LeadRow) => `${lead.name || lead.clinic_name || lead.email || lead.phone || lead.id.slice(0, 8)}${lead.email ? ` · ${lead.email}` : ''}`;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!otherId) return setError(t('leads.merge.choose'));
    setBusy(true);
    setError(null);
    try {
      await leadsApi.merge(leadId, otherId);
      onMerged();
      onClose();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={t('leads.merge.title')}
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="merge-lead-form" isLoading={busy} disabled={!otherId}>
            {t('leads.merge.confirm')}
          </Button>
        </>
      }
    >
      <form id="merge-lead-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {error && <Alert variant="error">{error}</Alert>}
        <p className="text-md text-text-secondary">{t('leads.merge.explain')}</p>
        <Input name="q" label={t('leads.search')} value={q} onChange={(e) => setQ(e.target.value)} />
        <Select
          name="other_id"
          label={t('leads.merge.other')}
          placeholder={t('leads.merge.choose')}
          value={otherId}
          options={results.map((lead) => ({ value: lead.id, label: label(lead) }))}
          onChange={(e) => setOtherId(e.target.value)}
        />
      </form>
    </Modal>
  );
}
