import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ExternalLink } from 'lucide-react';
import * as branchesApi from '../../api/branches';
import { isApiError } from '../../api/client';
import { Card, SegmentedControl, useToast } from '../ui';

type CallMode = NonNullable<branchesApi.Branch['call_mode']>;
const MODES: readonly CallMode[] = ['table', 'sound', 'display'];

export interface CallModeCardProps {
  branch: branchesApi.Branch;
  /** Branches Write (Owner, Admin): others read the choice. */
  canWrite: boolean;
  onSaved: (branch: branchesApi.Branch) => void;
}

/**
 * 041 (MVP v1.40 §8 rule 26; owner decision 2026-10-24): how *Call patient* reaches the branch's waiting room — the Owner's
 * choice by the clinic's size: the mark on the board only (a doctor working alone), a chime on the other open boards, or the
 * chime and a waiting-hall screen. One click saves it.
 */
export function CallModeCard({ branch, canWrite, onSaved }: CallModeCardProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const mode: CallMode = branch.call_mode ?? 'table';

  const choose = async (next: CallMode | null) => {
    if (!next || next === mode) return;
    setSaving(true);
    try {
      onSaved(await branchesApi.update(branch.id, { call_mode: next }));
      toast.show({ variant: 'success', message: t('branch_settings.calls.saved') });
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card title={t('branch_settings.calls.title')} aria-label={t('branch_settings.calls.title')}>
      <p className="mb-ds-3 text-sm text-text-secondary">{t('branch_settings.calls.intro')}</p>
      <SegmentedControl<CallMode>
        name="call_mode"
        aria-label={t('branch_settings.calls.title')}
        value={mode}
        wrap
        disabled={!canWrite || saving}
        options={MODES.map((m) => ({ value: m, label: t(`branch_settings.calls.modes.${m}`) }))}
        onChange={(next) => void choose(next)}
      />
      <p className="mt-ds-2 text-sm text-text-secondary">{t(`branch_settings.calls.hints.${mode}`)}</p>
      {mode === 'display' && (
        <Link to="/waiting-display" target="_blank" rel="noopener" className="mt-ds-3 inline-flex items-center gap-ds-1 text-sm font-semibold text-primary hover:underline">
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          {t('branch_settings.calls.open_display')}
        </Link>
      )}
    </Card>
  );
}

export default CallModeCard;
