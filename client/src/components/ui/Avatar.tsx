import { cn } from './cn';

export interface AvatarProps {
  name?: string;
  src?: string;
  alt?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  shape?: 'circle' | 'rounded';
  className?: string;
}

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
export const Avatar = ({ name, src, alt, size = 'md', shape = 'circle', className = '' }: AvatarProps) => {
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
      {initialsOf(name)}
    </span>
  );
};
