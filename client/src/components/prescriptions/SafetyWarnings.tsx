import { useTranslation } from 'react-i18next';
import { AlertTriangle, Info, ShieldAlert } from 'lucide-react';
import { cn } from '../ui';
import type { Severity, Warning } from './safety';
import { warningText } from './labels';

const ICONS: Record<Severity, typeof Info> = { high: ShieldAlert, caution: AlertTriangle, info: Info };
const TONE: Record<Severity, string> = {
  high: 'border-danger bg-danger-bg text-danger-text',
  caution: 'border-warning bg-warning-bg text-warning-text',
  info: 'border-info bg-info-bg text-info-text',
};

export interface SafetyWarningsProps {
  warnings: readonly Warning[];
  className?: string;
}

/**
 * 053 (MVP v1.51 §28 RX9–RX10, D5): the draft's warnings — each with its icon and its severity in words (never colour alone),
 * high first. They never block: a high one is answered by *Issue anyway* (the editor's button) with an optional reason.
 */
export function SafetyWarnings({ warnings, className }: SafetyWarningsProps) {
  const { t } = useTranslation();
  if (warnings.length === 0) return null;
  return (
    <section aria-label={t('prescriptions.panel.warnings_title')} data-testid="safety-warnings" className={cn('space-y-ds-2', className)}>
      <h4 className="text-sm font-semibold text-text">{t('prescriptions.panel.warnings_title')}</h4>
      <ul className="space-y-ds-1">
        {warnings.map((warning) => {
          const Icon = ICONS[warning.severity];
          return (
            <li key={warning.key} data-severity={warning.severity} className={cn('flex items-start gap-ds-2 rounded-md border p-ds-2 text-sm', TONE[warning.severity])}>
              <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                <span className="font-semibold">{t(`prescriptions.severities.${warning.severity}`)}: </span>
                {warningText(warning, t)}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default SafetyWarnings;
