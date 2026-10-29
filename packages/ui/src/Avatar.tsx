import { cn } from './cn';

export interface AvatarProps {
  name?: string;
  src?: string;
  alt?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  shape?: 'circle' | 'rounded';
  /** A male / female patient shows the matching symbol instead of initials. */
  gender?: string | null;
  className?: string;
}

export interface PersonFigureProps {
  gender: 'male' | 'female';
  className?: string;
}

/**
 * Person figures (head + body): male has shoulders, female a dress-shaped body. Drawn in currentColor, decorative — the
 * label or the name beside it says who it is. 048 (MVP v1.46 §7 rule 12, `gender` row): exported for the Male / Female
 * buttons, so the choice and the picture of a patient without a photo show the same figure.
 */
export const PersonFigure = ({ gender, className }: PersonFigureProps) =>
  gender === 'male' ? (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <circle cx="12" cy="7" r="4" />
      <path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2z" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <circle cx="12" cy="6" r="3.8" />
      <path d="M12 11c-2 0-3.2 1.4-3.8 3.4L5.5 21h13l-2.7-6.6C15.2 12.4 14 11 12 11z" />
    </svg>
  );

const iconSizes = { sm: 'h-4 w-4', md: 'h-5 w-5', lg: 'h-10 w-10', xl: 'h-12 w-12' };

const sizes = {
  sm: 'h-7 w-7 text-[11px]',
  md: 'h-10 w-10 text-sm',
  lg: 'h-20 w-20 text-[28px]',
  xl: 'h-[100px] w-[100px] text-[36px]',
};

export const initialsOf = (name = ''): string =>
  name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

// Image or initials on the primary gradient (reference: .table-avatar, .profile-avatar-*).
export const Avatar = ({ name, src, alt, size = 'md', shape = 'circle', gender, className = '' }: AvatarProps) => {
  const radius = shape === 'circle' ? 'rounded-full' : 'rounded-md';
  if (src) {
    return <img src={src} alt={alt ?? name ?? ''} className={cn('shrink-0 border border-border object-cover', sizes[size], radius, className)} />;
  }
  return (
    <span
      role="img"
      aria-label={name}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center bg-gradient-to-br from-primary to-primary-strong font-bold leading-none text-on-primary',
        sizes[size],
        radius,
        className
      )}
    >
      {gender === 'male' || gender === 'female' ? <PersonFigure gender={gender} className={iconSizes[size]} /> : initialsOf(name)}
    </span>
  );
};
