import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import { useFormatTime } from '../../utils/time';
import { clockTime } from './format';
import { Button, cn } from '../ui';

export interface GeneratedAtProps {
  /** When the figures were worked out (`generated_at`, an ISO instant); nothing is said before the first answer. */
  generatedAt: string | null | undefined;
  /** *Refresh*: recomputes the figures (`fresh=true`). Without it only the time is shown. */
  onRefresh?: (() => void) | null;
  refreshing?: boolean;
  className?: string;
}

/**
 * 025 contracts/ui.md (*GeneratedAt*, FR-034, D12): *As of 10:42* — when the figures on screen were worked out, in the
 * user's time format — and the *Refresh* icon button that recomputes them.
 */
export function GeneratedAt({ generatedAt, onRefresh, refreshing = false, className }: GeneratedAtProps) {
  const { t } = useTranslation();
  const formatTime = useFormatTime();
  const time = generatedAt ? clockTime(generatedAt) : '';

  return (
    <div className={cn('flex items-center gap-ds-2 text-sm text-text-faint', className)}>
      {time && <span data-testid="generated-at">{t('reports.as_of', { time: formatTime(time) })}</span>}
      {onRefresh && (
        <Button variant="ghost" size="sm" iconOnly aria-label={t('reports.refresh')} title={t('reports.refresh')} isLoading={refreshing} onClick={onRefresh}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

export default GeneratedAt;
