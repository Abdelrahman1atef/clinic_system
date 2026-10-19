import { Badge, type BadgeVariant } from '@clinic/ui';
import type { Lang, SpecialtyStatus } from '../data/site';
import { useCopy } from './copy';

/** 031 (LANDING §6.2): every specialty card shows its real status — always as words, never colour alone. */
const VARIANT: Record<SpecialtyStatus, BadgeVariant> = {
  available: 'success',
  partial: 'info',
  beta: 'primary',
  planned: 'warning',
  in_development: 'warning',
  requested: 'neutral',
};

export function StatusChip({ status }: { status: SpecialtyStatus; lang?: Lang }) {
  return <Badge variant={VARIANT[status]}>{useCopy().status[status]}</Badge>;
}

export default StatusChip;
