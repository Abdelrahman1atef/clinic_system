import type { EInvoicingProvider, Submission } from './provider';

/**
 * 032 (research R8): the sandbox e-invoicing provider — clears every standard invoice and records the report of every
 * simplified one, as the real provider will once ZATCA onboarding is done. `setSandboxFailure` makes it unreachable
 * (documents stay pending and are retried) or rejecting (finance sees the message) for tests and walks.
 */
type FailureMode = 'none' | 'unavailable' | 'reject';

let failure: FailureMode = 'none';

export const setSandboxFailure = (mode: FailureMode) => {
  failure = mode;
};

export const sandboxEInvoicing: EInvoicingProvider = {
  name: 'sandbox',
  async submit(document): Promise<Submission> {
    if (failure === 'unavailable') throw new Error('Sandbox e-invoicing provider unavailable');
    if (failure === 'reject') return { status: 'rejected', message: 'Sandbox rejection: buyer VAT number is not valid' };
    return document.type === 'standard' ? { status: 'cleared' } : { status: 'reported' };
  },
};
