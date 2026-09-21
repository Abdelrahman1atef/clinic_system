import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { usePermissions } from '../hooks/usePermissions';

/** Route guard: renders children only when the user holds one of the given grants, else redirects to the dashboard. */
export const RequirePermission = ({ permission, children }: { permission: string | string[]; children: ReactNode }) => {
  const { canAny } = usePermissions();
  if (!canAny(Array.isArray(permission) ? permission : [permission])) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
};

export default RequirePermission;
