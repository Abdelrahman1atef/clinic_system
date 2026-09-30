import { Mars, Venus } from 'lucide-react';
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
        'inline-flex shrink-0 select-none items-center justify-center bg-gradient-to-br from-primary to-primary-strong font-bold leading-none text-white',
        sizes[size],
        radius,
        className
      )}
    >
      {gender === 'male' ? <Mars className={iconSizes[size]} aria-hidden="true" /> : gender === 'female' ? <Venus className={iconSizes[size]} aria-hidden="true" /> : initialsOf(name)}
    </span>
  );
};
