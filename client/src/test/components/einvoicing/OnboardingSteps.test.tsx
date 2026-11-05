import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import OnboardingSteps from '../../../components/einvoicing/OnboardingSteps';
import type { ComplianceResult, EInvoiceStatus, EInvoiceStep } from '../../../api/einvoicing';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

const STEPS: EInvoiceStep[] = ['tax_details', 'unit', 'compliance_csid', 'compliance_checks', 'production_csid'];

/** A status whose first `done` steps are done and the next one is current. */
const statusAt = (done: number, unit: EInvoiceStatus['unit'] = null, missing: string[] = []): EInvoiceStatus => ({
  settings: null,
  unit,
  decision: 'off',
  certificate: { expires_at: null, days_left: null, notice_days: [30, 7], expired: false },
  counts: { pending: 0, reported: 0, cleared: 0, rejected: 0 },
  oldest_pending_at: null,
  steps: STEPS.map((step, i) => ({ step, state: i < done ? 'done' : i === done ? 'current' : 'todo' })),
  missing_tax_details: missing,
});
const unit = (status: 'registered' | 'compliance' | 'onboarded'): NonNullable<EInvoiceStatus['unit']> => ({
  id: 'u1', environment: 'sandbox', status, certificate_expires_at: null, compliance_checks: [], last_icv: '0', onboarded_at: null, revoked_at: null,
});

const show = (props: Partial<React.ComponentProps<typeof OnboardingSteps>> = {}) => {
  const handlers = { onStart: vi.fn(), onCsid: vi.fn(), onChecks: vi.fn(), onProduction: vi.fn() };
  renderPage(<OnboardingSteps status={statusAt(1, null)} canManage busy={null} checks={null} {...handlers} {...props} />);
  return handlers;
};

/** 063 T028: the five steps, the one action each needs, retry after a refused step, Owner versus reader, Arabic. */
describe('<OnboardingSteps>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('marks the finished steps and offers only the current one', () => {
    show({ status: statusAt(1, null) });
    expect(screen.getByRole('button', { name: 'Create unit' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
    expect(document.querySelector('[aria-current="step"]')).toHaveTextContent('Create the e-invoicing unit');
  });

  it('refuses to create the unit while tax details are missing, and names them', () => {
    show({ status: statusAt(0, null, ['vat_number', 'address_city']) });
    expect(screen.getByText(/VAT number/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create unit' })).not.toBeInTheDocument();
  });

  it('sends the one-time code only when it is six digits, then clears it', async () => {
    const handlers = show({ status: statusAt(2, unit('registered')) });
    const connect = screen.getByRole('button', { name: 'Connect' });
    expect(connect).toBeDisabled();
    const input = screen.getByLabelText('One-time code');
    await userEvent.type(input, '12a34');
    expect(input).toHaveValue('1234');
    await userEvent.type(input, '56');
    await userEvent.click(connect);
    expect(handlers.onCsid).toHaveBeenCalledWith('123456');
    expect(input).toHaveValue('');
  });

  it('shows every check result and holds the production step back until all pass; a retry is the same button', async () => {
    const failed: ComplianceResult = { passed: false, pending: ['simplified_debit_note'], results: [{ name: 'simplified_invoice', passed: true }, { name: 'simplified_credit_note', passed: false, message: 'BR-KSA-12 seller address' }] };
    const handlers = show({ status: statusAt(3, unit('compliance')), checks: failed });
    expect(screen.getByText(/BR-KSA-12 seller address/)).toBeInTheDocument();
    expect(screen.getByText(/Some checks are not done yet/)).toBeInTheDocument();
    // the production step is not offered while a check is open
    expect(screen.queryByRole('button', { name: 'Get production certificate' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Run checks' }));
    expect(handlers.onChecks).toHaveBeenCalledTimes(1);
  });

  it('offers the production certificate once the checks passed', async () => {
    const handlers = show({ status: statusAt(3, unit('compliance')), checks: { passed: true, pending: [], results: [{ name: 'simplified_invoice', passed: true }] } });
    await userEvent.click(screen.getByRole('button', { name: 'Get production certificate' }));
    expect(handlers.onProduction).toHaveBeenCalledTimes(1);
  });

  it('a reader sees the steps but no action', () => {
    show({ canManage: false, status: statusAt(1, null) });
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('Create the e-invoicing unit')).toBeInTheDocument();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    show({ status: statusAt(1, null) });
    expect(screen.getByRole('button', { name: 'إنشاء الوحدة' })).toBeInTheDocument();
    expect(screen.getByText('إنشاء وحدة الفوترة الإلكترونية')).toBeInTheDocument();
  });
});
