import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2 } from 'lucide-react';
import { Button, cn } from '../ui';

export interface VisitPanel {
  id: string;
  label: string;
  icon: ReactNode;
  /** A completion tick (the guided-visit marks of 018) — never a gate. */
  done?: boolean;
  /** How many records the section holds (findings, services, documents…); hidden at 0. */
  count?: number;
}

/**
 * Reception walk 2026-10-19 (owner's tester): the visit opens one section at a time from a row of large buttons —
 * Complaint, Diagnosis, Services, Dental chart, Perio, Plan, Documents, Summary — instead of one long page. Each button
 * shows its tick or count; the open one is pressed. Keeps the 018 step-bar hooks (`data-testid="step-bar"`,
 * `data-step`, `data-done`) so the step marks stay checkable.
 */
export function VisitPanelBar({ panels, active, onSelect, className }: { panels: VisitPanel[]; active: string; onSelect: (id: string) => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t('encounter.panels.label')} data-testid="step-bar" className={className}>
      {/* Owner 2026-10-23: every button the same height whatever its text — equal rows (`auto-rows-fr`), each button
          filling its cell, the label always two lines tall and the count line always reserved (hidden at 0); on wide screens
          one row whatever the number of sections (Earlier visits, Skin). */}
      <ul className="grid auto-rows-fr grid-cols-2 gap-ds-2 sm:grid-cols-4 xl:auto-cols-fr xl:grid-flow-col xl:grid-cols-none">
        {panels.map((panel) => {
          const pressed = panel.id === active;
          return (
            <li key={panel.id} className="flex">
              <Button
                variant={pressed ? 'primary' : 'secondary'}
                aria-pressed={pressed}
                data-step={panel.id}
                data-done={panel.done ? 'true' : undefined}
                onClick={() => onSelect(panel.id)}
                className={cn('h-full w-full flex-col justify-center gap-ds-1 py-ds-3 text-center', pressed && 'shadow-sm')}
              >
                <span className="flex items-center gap-ds-1" aria-hidden="true">
                  {panel.icon}
                  {panel.done && <CheckCircle2 className={cn('h-4 w-4', pressed ? 'text-on-primary' : 'text-success')} />}
                </span>
                <span className="flex min-h-[2lh] items-center text-sm font-semibold leading-tight">{panel.label}</span>
                <span className={cn('text-sm tabular-nums opacity-80', !panel.count && 'invisible')} aria-hidden={!panel.count || undefined}>
                  {panel.count || 0}
                </span>
                {panel.done && <span className="sr-only">{t('stepbar.completed')}</span>}
              </Button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
