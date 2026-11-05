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
 * Person figures (head + body): broad shoulders for male; long hair framing an open face for female. Decorative — the
 * label or the name beside it says who it is. 048 (MVP v1.46 §7 rule 12, `gender` row): exported for the Male / Female
 * buttons, so the choice and the picture of a patient without a photo show the same figure.
 */
export const PersonFigure = ({ gender, className }: PersonFigureProps) =>
  gender === 'male' ? (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true" focusable="false">
      <circle cx="12" cy="7" r="4" />
      <path d="M9 13l3 3 3-3a6 6 0 0 1 6 6v2H3v-2a6 6 0 0 1 6-6z" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true" focusable="false">
      <path
        fillRule="evenodd"
        d="M12 2a6 6 0 0 0-6 6v5.5c0 .8-.4 1.5-1 2 1.5.6 3.1.7 4.5.2V12a4.5 4.5 0 0 0 5 0v3.7c1.4.5 3 .4 4.5-.2-.6-.5-1-1.2-1-2V8a6 6 0 0 0-6-6zm-3 4c1.4 1.8 3.4 2.7 6 2.8V9a3 3 0 0 1-6 0V6z"
      />
      <path d="M9.5 14.5a2.5 2.5 0 0 0 5 0l2 .9a5.5 5.5 0 0 1 3 3.4l.7 2.2H3.8l.7-2.2a5.5 5.5 0 0 1 3-3.4z" />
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
