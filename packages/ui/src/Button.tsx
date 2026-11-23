import type { ButtonHTMLAttributes, Ref } from 'react';
import { cn } from './cn';

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'rail';
type Size = 'md' | 'sm';

interface BaseProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  isLoading?: boolean;
  /** The button element, e.g. as the anchor of a `Popover` (021). */
  ref?: Ref<HTMLButtonElement>;
}

/** Icon-only buttons have no visible text, so an accessible name is mandatory. */
type IconOnlyProps = BaseProps & { iconOnly: true; 'aria-label': string };
type TextProps = BaseProps & { iconOnly?: false };

export type ButtonProps = IconOnlyProps | TextProps;

const base =
  'inline-flex items-center justify-center gap-ds-2 rounded-sm font-semibold leading-[1.35] transition duration-base ease-ds ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ' +
  'disabled:opacity-50 disabled:cursor-not-allowed';

const variants: Record<Variant, string> = {
  primary: 'bg-primary text-on-primary shadow-primary hover:bg-primary-hover active:bg-primary-strong',
  secondary: 'bg-surface text-text border border-border hover:border-control-border hover:bg-surface-subtle',
  danger: 'bg-transparent text-danger border border-transparent hover:bg-danger-bg hover:text-danger-text',
  ghost: 'bg-transparent text-text-secondary hover:bg-table-header hover:text-text',
  // 068: an action on the teal side menu (the Owner's *Clinic settings*), styled like the menu's own links
  rail: 'bg-transparent text-rail-text hover:bg-rail-hover focus-visible:ring-rail-text focus-visible:ring-offset-rail',
};

const sizes: Record<Size, string> = {
  md: 'px-ds-5 py-[10px] text-md',
  sm: 'px-ds-3 py-[6px] text-sm',
};

const iconSizes: Record<Size, string> = {
  md: 'w-10 h-10 p-0',
  sm: 'w-8 h-8 p-0',
};

/** Class recipe for elements that must look like a button (e.g. router links) without nesting interactives. */
export const buttonClassName = ({ variant = 'primary', size = 'md', iconOnly = false, className = '' }: { variant?: Variant; size?: Size; iconOnly?: boolean; className?: string } = {}) =>
  cn(base, variants[variant], iconOnly ? iconSizes[size] : sizes[size], className);

export const Button = ({
  children,
  variant = 'primary',
  size = 'md',
  iconOnly = false,
  isLoading,
  className = '',
  disabled,
  type = 'button',
  ...props
}: ButtonProps) => (
  <button
    type={type}
    className={cn(base, variants[variant], iconOnly ? iconSizes[size] : sizes[size], className)}
    disabled={disabled || isLoading}
    aria-busy={isLoading || undefined}
    {...props}
  >
    {isLoading && (
      <svg
        className={cn('h-4 w-4 animate-spin text-current motion-reduce:animate-none', !iconOnly && '-ms-1')}
        xmlns="http://www.w3.org/2000/svg"
        fill="none"
        viewBox="0 0 24 24"
        role="status"
        aria-hidden="true"
      >
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
        <path
          className="opacity-75"
          fill="currentColor"
          d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
        ></path>
      </svg>
    )}
    {children}
  </button>
);

export type { Variant as ButtonVariant, Size as ButtonSize };
