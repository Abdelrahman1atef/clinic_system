import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import { ApiError } from '../../../api/client';
import { einvoiceRefusalFix } from '../../../api/einvoicing';
import { RefusalActions } from '../../../components/einvoicing/RefusalActions';
import { adminUser, receptionistUser } from '../../mocks/api';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}</p>;
};

const withGrants = (base: typeof adminUser, extra: string[]) => {
  const permissions = [...base.permissions, ...extra];
  return { ...base, permissions, scopes: Object.fromEntries(permissions.map((p) => [p, 'all'])) };
};

const show = (fix: Parameters<typeof RefusalActions>[0]['fix'], user: typeof adminUser = withGrants(adminUser, ['einvoicing:manage']), onLeave?: () => void) =>
  renderPage(<RefusalActions fix={fix} patientId="p7" onLeave={onLeave} />, {
    route: '/billing/invoices/i1',
    path: '/billing/invoices/:id',
    user,
    extraRoutes: (
      <>
        <Route path="/patients/:id/edit" element={<Where />} />
        <Route path="/admin/einvoicing" element={<Where />} />
      </>
    ),
  });

/** 063 T061 (spec FR-032, US2 scenario 8): a refused issue names its way forward, and the front desk is taken there in one click. */
describe('desk blockers: the refused issue', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('reads the ways forward from a refused issue, and from nothing else', () => {
    const refused = new ApiError(409, 'The patient national ID is missing', {}, { fix: ['patient_national_id', 'admit_unpaid', 'something_new'] });
    expect(einvoiceRefusalFix(refused)).toEqual(['patient_national_id', 'admit_unpaid']);
    expect(einvoiceRefusalFix(new ApiError(409, 'Stale', {}, { code: 'stale_write' }))).toBeNull();
    // #57: the onboarding step answers 422 for an unreadable certificate, so a fix on a 422 is read too.
    expect(einvoiceRefusalFix(new ApiError(422, 'Unreadable', {}, { fix: ['renew_certificate'] }))).toEqual(['renew_certificate']);
    expect(einvoiceRefusalFix(new ApiError(422, 'No fix', {}, { code: 'stale_write' }))).toBeNull();
    expect(einvoiceRefusalFix(new ApiError(409, 'Empty', {}, { fix: ['unknown'] }))).toBeNull();
    expect(einvoiceRefusalFix(new Error('plain'))).toBeNull();
  });

  it('a missing citizen ID leads to the patient file and closes the dialog first', async () => {
    const onLeave = vi.fn();
    show(['patient_national_id', 'admit_unpaid'], undefined, onLeave);
    expect(screen.queryByRole('button', { name: 'Open e-invoicing' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Fix the patient file' }));
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('target /patients/p7/edit')).toBeInTheDocument();
  });

  it('an invalid certificate leads to the e-invoicing page for someone who may re-issue it', async () => {
    show(['renew_certificate', 'emergency_switch']);
    await userEvent.click(screen.getByRole('button', { name: 'Open e-invoicing' }));
    expect(await screen.findByText('target /admin/einvoicing')).toBeInTheDocument();
  });

  it('offers no certificate button to someone who may read e-invoicing but not re-issue it (#57)', () => {
    // The page's controls are all `einvoicing:manage`, so a reader would get a button whose next click cannot work.
    show(['renew_certificate'], withGrants(adminUser, ['einvoicing:read']));
    expect(screen.queryByRole('button', { name: 'Open e-invoicing' })).not.toBeInTheDocument();
  });

  it('offers nothing to someone who may not open the place to fix it', () => {
    const noEinvoicing = show(['renew_certificate'], adminUser);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    noEinvoicing.unmount();
    const reader = { ...receptionistUser, permissions: receptionistUser.permissions.filter((p) => p !== 'patients:update') };
    show(['patient_national_id'], reader as typeof adminUser);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    show(['patient_national_id']);
    expect(screen.getByRole('button', { name: 'تصحيح ملف المريض' })).toBeInTheDocument();
  });
});
