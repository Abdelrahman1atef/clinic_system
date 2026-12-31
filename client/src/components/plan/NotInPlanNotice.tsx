import { useTranslation } from 'react-i18next';
import { Alert } from '../ui';
import { useEntitlements } from '../../hooks/useEntitlements';
import { refusalCopy } from './store';

export interface NotInPlanNoticeProps {
  /** The record module key, e.g. `dental.perio`. Renders only while the plan leaves it read-only. */
  module: string;
  className?: string;
}

/**
 * 028 (§25 P33): explains why a record section has no *New* / *Edit* actions — existing records stay readable.
 *
 * 079 WP-24 T140-01: and explains which refusal it is. A module the clinic could never buy - its specialty, an override, a switch - used to read here as
 * "included in a higher plan or another specialty", which points a clinic at a purchase that would grant nothing, at the exact moment it is refused. The
 * reason comes from the session, computed by the resolver, so this sentence and the store's state for the same module are one answer.
 */
export function NotInPlanNotice({ module, className }: NotInPlanNoticeProps) {
  const { t } = useTranslation();
  const { isReadOnly, withheldReason } = useEntitlements();
  if (!isReadOnly(module)) return null;

  const withheld = withheldReason(module);
  const copy = refusalCopy(withheld?.reason ?? null, withheld?.flag_state ?? null);
  const params: Record<string, string> = { module: t(`modules.${module}.name`) };
  if (withheld?.reason === 'prerequisite' && withheld.prerequisite) params.prerequisite = t(`modules.${withheld.prerequisite}.name`);

  return (
    <Alert variant="info" className={className}>
      <strong className="font-semibold">{t(copy.title)}</strong> {t(copy.body, params)}
    </Alert>
  );
}

export default NotInPlanNotice;
