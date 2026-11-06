import { useState } from 'react';
import { Check, Circle, CircleDot } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Input } from '../ui';
import type { ComplianceResult, EInvoiceStatus, EInvoiceStep } from '../../api/einvoicing';

/**
 * 063 (spec US1, FR-001..FR-006): the five onboarding steps with the one action each needs. Every step can be retried; a refused step shows ZATCA's reason
 * (the page's error banner) and nothing else changes. The one-time code is typed here, used once and never kept.
 */
interface Props {
  status: EInvoiceStatus;
  canManage: boolean;
  /** The step currently running, if any. */
  busy: EInvoiceStep | null;
  checks: ComplianceResult | null;
  onStart: () => void;
  onCsid: (otp: string) => void;
  onChecks: () => void;
  onProduction: () => void;
}

const OTP = /^\d{6}$/;

export default function OnboardingSteps({ status, canManage, busy, checks, onStart, onCsid, onChecks, onProduction }: Props) {
  const { t } = useTranslation();
  const [otp, setOtp] = useState('');

  const action = (step: EInvoiceStep) => {
    if (!canManage) return null;
    switch (step) {
      case 'unit':
        return (
          <Button size="sm" onClick={onStart} isLoading={busy === 'unit'} disabled={status.missing_tax_details.length > 0}>
            {t('einvoicing.steps_action.unit')}
          </Button>
        );
      case 'compliance_csid':
        return (
          <div className="flex flex-wrap items-end gap-ds-3">
            <div className="w-48">
              <Input name="otp" dir="ltr" inputMode="numeric" maxLength={6} label={t('einvoicing.otp_label')} hint={t('einvoicing.otp_hint')} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} />
            </div>
            <Button
              size="sm"
              isLoading={busy === 'compliance_csid'}
              disabled={!OTP.test(otp)}
              onClick={() => {
                onCsid(otp);
                setOtp('');
              }}
            >
              {t('einvoicing.steps_action.compliance_csid')}
            </Button>
          </div>
        );
      case 'compliance_checks':
        return (
          <Button size="sm" onClick={onChecks} isLoading={busy === 'compliance_checks'}>
            {t('einvoicing.steps_action.compliance_checks')}
          </Button>
        );
      case 'production_csid':
        return (
          <Button size="sm" onClick={onProduction} isLoading={busy === 'production_csid'} disabled={!checks?.passed}>
            {t('einvoicing.steps_action.production_csid')}
          </Button>
        );
      default:
        return null;
    }
  };

  // The step that is `current` is the one whose action is offered; the checks and production steps share a unit state, so the first of them speaks until it is done.
  const current = status.steps.find((s) => s.state === 'current')?.step;
  const unitState = status.unit?.status;

  return (
    <ol className="flex flex-col gap-ds-4">
      {status.steps.map(({ step, state }) => {
        const offered =
          step === current ||
          (step === 'compliance_checks' && unitState === 'compliance') ||
          (step === 'production_csid' && unitState === 'compliance' && checks?.passed === true);
        const Icon = state === 'done' ? Check : state === 'current' ? CircleDot : Circle;
        return (
          <li key={step} className="flex flex-col gap-ds-2" aria-current={state === 'current' ? 'step' : undefined}>
            <div className="flex items-center gap-ds-3">
              <Icon className={state === 'done' ? 'text-success' : state === 'current' ? 'text-primary' : 'text-text-faint'} aria-hidden />
              <span className="text-md font-semibold text-text-primary">{t(`einvoicing.steps.${step}`)}</span>
              <span className="text-sm text-text-secondary">{t(`einvoicing.step_states.${state}`)}</span>
            </div>
            <p className="ms-ds-8 text-sm text-text-secondary">{t(`einvoicing.steps_help.${step}`)}</p>
            {step === 'tax_details' && status.missing_tax_details.length > 0 && (
              <p className="ms-ds-8 text-sm text-warning">{t('einvoicing.missing', { fields: status.missing_tax_details.map((f) => t(`einvoicing.fields.${f}`)).join('، ') })}</p>
            )}
            {step === 'compliance_checks' && checks && (
              <ul className="ms-ds-8 text-sm">
                {checks.results.map((r) => (
                  <li key={r.name} className={r.passed ? 'text-success' : 'text-danger'}>
                    {t(`einvoicing.check_names.${r.name}`, { defaultValue: r.name })}: {r.passed ? t('einvoicing.check_passed') : (r.message ?? t('einvoicing.check_failed'))}
                  </li>
                ))}
              </ul>
            )}
            {offered && state !== 'done' && <div className="ms-ds-8">{action(step)}</div>}
            {step === 'compliance_checks' && checks && !checks.passed && <Alert variant="warning" className="ms-ds-8">{t('einvoicing.checks_pending')}</Alert>}
          </li>
        );
      })}
    </ol>
  );
}
