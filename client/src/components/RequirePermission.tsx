import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router-dom';
import { usePermissions } from '../hooks/usePermissions';

export interface RequirePermissionProps {
  permission: string | string[];
  /** 023: the grant must be held with full scope (not own records / summary) — e.g. the branch's message log, which a doctor's summary scope cannot read. */
  fullScope?: boolean;
  children: ReactNode;
}

const split = (pair: string): [string, string] => {
  const [resource, action] = pair.split(':');
  return [resource, action];
};

/**
 * issue 103: the screen needs a grant the clinic's plan leaves out. `can` is false for such a pair, so the guard used to send the
 * person to the dashboard with nothing said - and where the withheld screen was the only way to do the thing (accounting
 * setup, on a plan entitled read-only), the work became impossible with no explanation. #84 fixed the same class one screen
 * over, for a control; this is the route-level version of it.
 */
function NotInPlanScreen() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-xl space-y-ds-4 p-ds-6">
      <h1 className="text-xl font-semibold text-text">{t('plan.notInPlan.screenTitle')}</h1>
      <p className="text-md text-text-secondary">{t('plan.notInPlan.screenBody')}</p>
      <Link to="/dashboard" className="text-md font-medium text-primary underline">
        {t('plan.notInPlan.screenBack')}
      </Link>
    </div>
  );
}

/**
 * Route guard: renders children when the user holds one of the given grants (at full scope with `fullScope`). When the plan
 * withheld every one of them, it says so on the screen instead of redirecting (issue 103); anything else that fails still redirects
 * to the dashboard, so a wrong address or a genuinely missing role grant does not look like a plan problem.
 */
export const RequirePermission = ({ permission, fullScope = false, children }: RequirePermissionProps) => {
  const { canAny, canFullyAny, withheldByPlan } = usePermissions();
  const pairs = Array.isArray(permission) ? permission : [permission];
  if (fullScope ? canFullyAny(pairs) : canAny(pairs)) return <>{children}</>;
  if (pairs.every((pair) => withheldByPlan(...split(pair)))) return <NotInPlanScreen />;
  return <Navigate to="/dashboard" replace />;
};

export default RequirePermission;
