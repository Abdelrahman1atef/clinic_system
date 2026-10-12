import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Skeleton } from '@clinic/ui';
import { useAuth } from '../context/AuthContext';
import type { PlatformPermission } from '../permissions';

/**
 * Route guard. While the cookie is being checked on load it shows a skeleton (never a flash of the sign-in page);
 * signed out it goes to the sign-in screen and returns to the page afterwards; a missing permission goes home.
 */
export default function RequireAuth({ children, permission }: { children: ReactNode; permission?: PlatformPermission }) {
  const { status, can } = useAuth();
  const location = useLocation();
  if (status === 'restoring') {
    return (
      <div className="p-ds-7">
        <Skeleton className="h-8 w-48" />
      </div>
    );
  }
  if (status === 'signed-out') return <Navigate to="/sign-in" replace state={{ from: location.pathname }} />;
  if (permission && !can(permission)) return <Navigate to="/" replace />;
  return <>{children}</>;
}
