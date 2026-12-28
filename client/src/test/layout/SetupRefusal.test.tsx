import { describe, it, expect, beforeEach } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import SetupRefusal from '../../layout/SetupRefusal';
import { ApiError, SETUP_REQUIRED_EVENT, isSetupRefusal } from '../../api/client';
import { flushRouteCommit, renderPage } from '../render';
import { adminUser, receptionistUser } from '../mocks/api';
import { switchLanguage } from '../setup';

/** 049 (MVP v1.47 §5 SR4): one toast for an action refused because a setup step is missing — *Fix it* for who may fix it. */
const MESSAGE = "Sara Nasser's consultation fee is not set yet — choose it in Billing settings first (0 means free).";
const refuse = (detail: Record<string, unknown>) =>
  act(() => {
    window.dispatchEvent(new CustomEvent(SETUP_REQUIRED_EVENT, { detail: { message: MESSAGE, code: 'setup_required', ...detail } }));
  });

const billingAdmin = { ...adminUser, permissions: [...adminUser.permissions, 'billing_settings:write'] };

describe('<SetupRefusal>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('shows the server\'s message with *Fix it* to the screen in the answer for a Services Write holder', async () => {
    renderPage(<SetupRefusal />, { user: billingAdmin as typeof adminUser, extraRoutes: <Route path="/admin/billing" element={<p>billing settings page</p>} /> });
    refuse({ item: 'consultation_fees', provider_id: 'd1', path: '/admin/billing?provider=d1' });
    expect(await screen.findByText(MESSAGE)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Fix it' }));
    await flushRouteCommit(() => screen.queryByText('billing settings page') !== null);
    expect(await screen.findByText('billing settings page')).toBeInTheDocument();
  });

  it('tells everyone else to ask an owner or an admin (no link they could not use)', async () => {
    renderPage(<SetupRefusal />, { user: receptionistUser });
    refuse({ item: 'billing', path: '/admin/billing' });
    expect(await screen.findByText(`${MESSAGE} Ask an owner or an admin to set it.`)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Fix it' })).not.toBeInTheDocument();
  });

  it('isSetupRefusal recognises the refusal, so callers skip their own toast', () => {
    expect(isSetupRefusal(new ApiError(409, MESSAGE, {}, { code: 'setup_required', item: 'billing', path: '/admin/billing' }))).toBe(true);
    expect(isSetupRefusal(new ApiError(409, 'Conflict', {}, { code: 'stale_update' }))).toBe(false);
    expect(isSetupRefusal(new ApiError(403, MESSAGE, {}, { code: 'setup_required' }))).toBe(false);
  });
});
