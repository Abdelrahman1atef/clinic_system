import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { usePermissions } from '../hooks/usePermissions';

export interface RequirePermissionProps {
  permission: string | string[];
  /** 023: the grant must be held with full scope (not own records / summary) — e.g. the branch's message log, which a doctor's summary scope cannot read. */
  fullScope?: boolean;
  children: ReactNode;
}

/** Route guard: renders children only when the user holds one of the given grants (at full scope with `fullScope`), else redirects to the dashboard. */
export const RequirePermission = ({ permission, fullScope = false, children }: RequirePermissionProps) => {
  const { canAny, canFullyAny } = usePermissions();
  const pairs = Array.isArray(permission) ? permission : [permission];
  if (!(fullScope ? canFullyAny(pairs) : canAny(pairs))) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
};

export default RequirePermission;
