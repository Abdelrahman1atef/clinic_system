import { describe, it, expect, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ExportMenu } from '../../../components/exchange/ExportMenu';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser, doctorUser } from '../../mocks/api';

/**
 * 021 US14 (clinical_exchange) T133 — "export menu permissions and locked anonymise toggle" (FR-088, FR-089,
 * §20). `ExportMenu` (planned client/src/components/exchange/ExportMenu.tsx, T136) is the entry point to
 * exporting a patient's chart/perio data: it must only render for a user holding `clinical_data:export` or
 * `clinical_data:export_anonymised` (usePermissions' `can`/`canAny`), and non-Owner/Admin users must never be
 * able to turn the *anonymise* toggle off (it is forced on and disabled for them).
 *
 * The component does not exist yet (T136) — this suite is written first and is expected to fail to resolve/run
 * until then.
 */
describe('<ExportMenu> (permission gating + locked anonymise toggle)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('is not rendered for a user with neither export grant', () => {
    const noGrant = { ...adminUser, permissions: adminUser.permissions.filter((p) => !p.startsWith('clinical_data:')) };
    renderPage(<ExportMenu patientId="p1" />, { user: noGrant });
    expect(screen.queryByRole('button', { name: /export/i })).not.toBeInTheDocument();
  });

  it('renders for Owner/Admin (clinical_data:export) and allows turning anonymise off', async () => {
    const user = userEvent.setup();
    const owner = { ...adminUser, permissions: [...adminUser.permissions, 'clinical_data:export', 'clinical_data:export_anonymised'] };
    renderPage(<ExportMenu patientId="p1" />, { user: owner });
    await user.click(screen.getByRole('button', { name: /export/i }));
    const toggle = await screen.findByRole('checkbox', { name: /anonymi[sz]e/i });
    expect(toggle).not.toBeDisabled();
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(toggle).not.toBeChecked();
  });

  it('renders for a doctor (clinical_data:export_anonymised, own) with the anonymise toggle locked on', async () => {
    const user = userEvent.setup();
    const doctor = { ...doctorUser, permissions: [...doctorUser.permissions, 'clinical_data:export_anonymised'] };
    renderPage(<ExportMenu patientId="p1" />, { user: doctor });
    await user.click(screen.getByRole('button', { name: /export/i }));
    const toggle = await screen.findByRole('checkbox', { name: /anonymi[sz]e/i });
    expect(toggle).toBeChecked();
    expect(toggle).toBeDisabled();
  });
});
