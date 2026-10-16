import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage } from './setup';
import FeatureFlags from '../pages/FeatureFlags';
import * as flagsApi from '../api/feature-flags';
import type { FeatureFlag } from '../api/feature-flags';
import { ApiError } from '../api/client';

vi.mock('../api/feature-flags');

const flag = (key: string, over: Partial<FeatureFlag> = {}): FeatureFlag => ({
  key, description: `Global switch for ${key}`, description_ar: `مفتاح عام للميزة ${key}`, default_enabled: true, starts_at: null, updated_at: '2026-10-10T10:00:00.000Z', overrides: 0, ...over,
});
const support = { ...owner, id: 's-1', role: 'platform_support' as const };

/** 028 T058 (§25 P44): the global switches — state, scheduled start, live override count; owners change them with a reason. */
describe('<FeatureFlags>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(flagsApi.list).mockResolvedValue([
      flag('dental.perio.3d', { overrides: 2 }),
      flag('core.reports', { default_enabled: false }),
      flag('core.segmentation', { starts_at: '2099-01-01T00:00:00.000Z' }),
    ]);
  });

  it('shows each switch as on, off or scheduled, with its override count', async () => {
    renderPage(<FeatureFlags />);
    const perio = await screen.findByTestId('flag-dental.perio.3d');
    expect(within(perio).getByText('On')).toBeInTheDocument();
    expect(within(perio).getByText('2')).toBeInTheDocument();
    expect(within(screen.getByTestId('flag-core.reports')).getByText('Off')).toBeInTheDocument();
    expect(within(screen.getByTestId('flag-core.segmentation')).getByText(/Starts/)).toBeInTheDocument();
  });

  it('lets an owner switch one off with a reason', async () => {
    vi.mocked(flagsApi.setFlag).mockResolvedValue(flag('dental.perio.3d', { default_enabled: false }));
    renderPage(<FeatureFlags />);
    const row = await screen.findByTestId('flag-dental.perio.3d');
    await userEvent.click(within(row).getByRole('button', { name: 'Change' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Switched on for everyone/ }));
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Emergency stop');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(flagsApi.setFlag).toHaveBeenCalledWith('dental.perio.3d', { default_enabled: false, starts_at: null, reason: 'Emergency stop' }));
    await waitFor(() => expect(flagsApi.list).toHaveBeenCalledTimes(2));
  });

  it('needs a reason before it sends anything', async () => {
    renderPage(<FeatureFlags />);
    const row = await screen.findByTestId('flag-core.reports');
    await userEvent.click(within(row).getByRole('button', { name: 'Change' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Please give a reason')).toBeInTheDocument();
    expect(flagsApi.setFlag).not.toHaveBeenCalled();
  });

  it('shows the API refusal (an essential module) inside the dialog', async () => {
    vi.mocked(flagsApi.setFlag).mockRejectedValue(new ApiError(422, 'An essential module cannot be switched off'));
    renderPage(<FeatureFlags />);
    const row = await screen.findByTestId('flag-core.reports');
    await userEvent.click(within(row).getByRole('button', { name: 'Change' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Trying');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('An essential module cannot be switched off')).toBeInTheDocument();
  });

  it('hides the Change buttons from a role that only reads', async () => {
    renderPage(<FeatureFlags />, { admin: support });
    await screen.findByTestId('flag-dental.perio.3d');
    expect(screen.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument();
  });

  it('is available in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<FeatureFlags />);
    expect(await screen.findByText('مفاتيح الميزات')).toBeInTheDocument();
  });
});
