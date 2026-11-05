/**
 * 063 (spec Clarifications, Q4 — OWNER DECISION PENDING): what the desk can do when the clinic's certificate is not valid. This file is the ONE place the rule
 * lives, so the owner's answer changes this file and nothing else.
 *
 * Recommended behaviour (the default built): a compliant invoice cannot be printed without a valid signature, so issuing is **blocked** with a clear
 * message; the Owner has an audited emergency switch that lets invoices out in Phase 1 form with a warning until the certificate is renewed.
 *   - `off`          the feature is not in use for this clinic (switch off or no settings): issue as today, no document.
 *   - `allow`        a valid onboarded certificate exists: make the signed document.
 *   - `allow_phase1` no valid certificate but the Owner's emergency switch is on: issue as today, Phase 1 QR, warning.
 *   - `block`        no valid certificate and no emergency switch: refuse the issue.
 */
export type GateDecision = 'off' | 'allow' | 'allow_phase1' | 'block';

export interface GateInput {
  settings: { enabled: boolean; emergency_phase1: boolean } | null;
  unit: { status: string; certificate_expires_at: Date | null } | null;
  now: Date;
}

export const decide = ({ settings, unit, now }: GateInput): GateDecision => {
  if (!settings || !settings.enabled) return 'off';
  const valid = !!unit && unit.status === 'onboarded' && !!unit.certificate_expires_at && unit.certificate_expires_at.getTime() > now.getTime();
  if (valid) return 'allow';
  return settings.emergency_phase1 ? 'allow_phase1' : 'block';
};
