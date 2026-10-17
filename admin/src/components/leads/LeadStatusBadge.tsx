import { useTranslation } from 'react-i18next';
import { Badge } from '@clinic/ui';
import type { LeadStatus } from '../../api/leads';

const VARIANT: Record<LeadStatus, 'neutral' | 'info' | 'primary' | 'warning' | 'success' | 'danger'> = {
  new: 'info', contacted: 'info', qualified: 'primary', demo_scheduled: 'primary', trial: 'warning', won: 'success', lost: 'danger', nurture: 'neutral',
};

/** A lead's status as a chip (028 US12). */
export default function LeadStatusBadge({ status }: { status: LeadStatus }) {
  const { t } = useTranslation();
  return <Badge variant={VARIANT[status]}>{t(`leads.statuses.${status}`)}</Badge>;
}
