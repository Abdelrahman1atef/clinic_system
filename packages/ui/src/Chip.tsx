import type { ButtonHTMLAttributes, Ref } from 'react';
import { cn } from './cn';

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** A toggle filter when set (`aria-pressed`); a plain action chip (e.g. "+1 week") when omitted. */
  pressed?: boolean;
  size?: 'sm' | 'md';
  /** A coloured chip (an alert): the colours replace the neutral ones, they are not stacked on them - two utilities for one property are decided by the order of the stylesheet, not by the class list. */
  tone?: 'danger' | 'warning' | 'info';
  /** The chip element, e.g. as the anchor of a `Popover` (021: the hub's alert chips). */
  ref?: Ref<HTMLButtonElement>;
}

const tones = {
  danger: 'border-danger-bg bg-danger-bg text-danger-text hover:bg-danger-bg hover:text-danger-text',
  warning: 'border-warning-bg bg-warning-bg text-warning-text hover:bg-warning-bg hover:text-warning-text',
  info: 'border-info-bg bg-info-bg text-info-text hover:bg-info-bg hover:text-info-text',
} as const;

const sizes = { sm: 'px-ds-3 py-[3px] text-sm', md: 'px-ds-4 py-[6px] text-md' } as const;

/** 014 research R1: a pill-shaped toggle or action — independent filters (Today, In progress), date shortcuts. */
export const Chip = ({ pressed, size = 'sm', tone, className, type = 'button', children, ...props }: ChipProps) => (
  <button
    type={type}
    aria-pressed={pressed}
    className={cn(
      'inline-flex items-center gap-ds-1 rounded-pill border font-medium leading-[1.35] transition duration-base ease-ds',
      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
      'disabled:cursor-not-allowed disabled:opacity-50',
      sizes[size],
      pressed
        ? 'border-primary bg-primary-light text-primary-strong'
        : tone
          ? tones[tone]
          : 'border-border bg-surface text-text-secondary hover:bg-table-header hover:text-text',
      className
    )}
    {...props}
  >
    {children}
  </button>
);

Chip.displayName = 'Chip';
