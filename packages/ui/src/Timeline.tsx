import type { ReactNode } from 'react';
import { cn } from './cn';

export type TimelineMarker = 'success' | 'info' | 'warning' | 'danger';

const markers: Record<TimelineMarker, string> = {
  success: 'bg-success',
  info: 'bg-info',
  warning: 'bg-warning',
  danger: 'bg-danger',
};

// Vertical event list (reference: .timeline, .timeline-item, .timeline-marker--*).
export const Timeline = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <ol className={cn('relative ms-[6px] space-y-ds-4 border-s border-border ps-ds-5', className)}>{children}</ol>
);

export interface TimelineItemProps {
  marker?: TimelineMarker;
  date?: string;
  title: string;
  children?: ReactNode;
}

export const TimelineItem = ({ marker = 'info', date, title, children }: TimelineItemProps) => (
  <li className="relative">
    <span aria-hidden="true" className={cn('absolute -start-[calc(var(--spacing-ds-5)+6.5px)] top-[5px] h-3 w-3 rounded-full', markers[marker])} />
    {date && <div className="text-[12px] text-text-faint">{date}</div>}
    <div className="text-md font-medium text-text">{title}</div>
    {children && <div className="mt-1 text-md text-text-secondary">{children}</div>}
  </li>
);
