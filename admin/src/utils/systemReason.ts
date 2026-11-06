/**
 * todo-later F-022 (final walk OPS-28): a status change the system made (no operator) carries an English sentence the server wrote (`Trial ended`, `Subscription payment failed`...).
 * The console shows it in the reader's language: a known sentence is looked up in `tenant.system_reasons`, anything else - an operator's own reason, a sentence added
 * later - is shown as it was written.
 */
export const SYSTEM_REASON_KEYS: Record<string, string> = {
  'Trial ended': 'trial_ended',
  'Trial grace period ended': 'trial_grace_ended',
  'Subscription paid': 'subscription_paid',
  'Subscription payment recovered': 'subscription_recovered',
  'Bank-transfer subscription started': 'bank_transfer_started',
  'Subscription payment failed': 'subscription_failed',
  'Subscription grace period ended unpaid': 'subscription_grace_ended',
  'Subscription ended': 'subscription_ended',
  'Subscription upgraded': 'subscription_upgraded',
};

export const systemReasonText = (reason: string, byOperator: boolean, t: (key: string) => string): string => {
  const key = byOperator ? undefined : SYSTEM_REASON_KEYS[reason];
  return key ? t(`tenant.system_reasons.${key}`) : reason;
};
