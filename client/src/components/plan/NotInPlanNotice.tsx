import { useTranslation } from 'react-i18next';
import { Alert } from '../ui';
import { useEntitlements } from '../../hooks/useEntitlements';

export interface NotInPlanNoticeProps {
  /** The record module key, e.g. `dental.perio`. Renders only while the plan leaves it read-only. */
  module: string;
  className?: string;
}

/** 028 (§25 P33): explains why a record section has no *New* / *Edit* actions — existing records stay readable. */
export function NotInPlanNotice({ module, className }: NotInPlanNoticeProps) {
  const { t } = useTranslation();
  const { isReadOnly } = useEntitlements();
  if (!isReadOnly(module)) return null;
  return (
    <Alert variant="info" className={className}>
      <strong className="font-semibold">{t('plan.notInPlan.title')}</strong>{' '}
      {t('plan.notInPlan.body', { module: t(`modules.${module}.name`) })}
    </Alert>
  );
}

export default NotInPlanNotice;
