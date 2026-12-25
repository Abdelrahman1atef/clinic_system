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
                className={cn('h-full w-full justify-center gap-ds-2 px-ds-3 py-ds-2 text-center', pressed && 'shadow-sm')}
              >
                {/* Owner's request 2026-11-23: one line - icon, name and count - instead of a tall tile. Owner walk 2026-12-25: the count of a
                    section carrying two indicators (its own icon and the completion tick) painted outside the pill, because every child of a flex
                    line was as wide as its content and the button could not fit them. The label is the one that gives way now (`min-w-0 truncate`),
                    so the count and the icons always stay inside the pill; both indicators are kept, they mean different things. */}
                <span className="flex shrink-0 items-center gap-ds-1 [&_svg]:h-4 [&_svg]:w-4" aria-hidden="true">
                  {panel.icon}
                  {panel.done && <CheckCircle2 className={cn('h-4 w-4', pressed ? 'text-on-primary' : 'text-success')} />}
                </span>
                <span className="min-w-0 truncate text-sm font-semibold leading-tight">{panel.label}</span>
                {panel.count ? <span className="shrink-0 text-sm tabular-nums opacity-80">{panel.count}</span> : null}
                {panel.done && <span className="sr-only">{t('stepbar.completed')}</span>}
              </Button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
