import { useTranslation } from 'react-i18next';
import { Badge, type BadgeVariant } from '@clinic/ui';
import type { TenantStatus } from '../api/tenants';

const VARIANT: Record<TenantStatus, BadgeVariant> = {
  active: 'success',
  trialing: 'info',
  past_due: 'warning',
  suspended: 'danger',
  cancelled: 'secondary',
  deleted: 'secondary',
};

/** A clinic's lifecycle status as a coloured badge. */
export default function StatusBadge({ status }: { status: TenantStatus }) {
  const { t } = useTranslation();
  return <Badge variant={VARIANT[status]}>{t(`statuses.${status}`)}</Badge>;
}
