import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage } from './setup';
import FeaturesTab from '../components/tenant/FeaturesTab';
import * as api from '../api/tenants';
import * as flagsApi from '../api/feature-flags';
import type { FeatureRow } from '../api/tenants';

vi.mock('../api/tenants');
vi.mock('../api/feature-flags');

const row = (key: string, over: Omit<Partial<FeatureRow>, 'sources'> & { sources?: Partial<FeatureRow['sources']> } = {}): FeatureRow => ({
  key, kind: 'tool', entitled: true, read_only: false, ...over,
  sources: { essential: false, plan: true, override: null, override_ends_at: null, specialty: true, flag: true, ...over.sources },
});
const support = { ...owner, id: 's-1', role: 'platform_support' as const };

/** 028 T058 (§25 P44): on the Features tab an owner switches a feature on or off for this clinic until a date, with a reason. */
describe('<FeaturesTab> overrides', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(api.features).mockResolvedValue([
      row('core.patients', { kind: 'essential', sources: { essential: true, plan: false } }),
      row('dental.perio.3d', { kind: 'sub_feature', entitled: false, sources: { flag: false } }),
      row('core.reports', { sources: { override: 'off', override_ends_at: '2099-12-01T00:00:00Z' } }),
    ]);
  });

  it('has no override button on an essential module', async () => {
    renderPage(<FeaturesTab tenantId="t1" />);
    const patients = await screen.findByTestId('feature-core.patients');
    expect(within(patients).queryByRole('button')).toBeNull();
  });

  it('sets an override with a state, an end date and a reason, then reloads', async () => {
    vi.mocked(flagsApi.setFeatureOverride).mockResolvedValue({ key: 'dental.perio.3d', enabled: true, reason: 'Pilot', ends_at: '2099-01-01T00:00:00.000Z', set_by: 'a-1', updated_at: '2026-10-10T10:00:00.000Z' });
    renderPage(<FeaturesTab tenantId="t1" />);
    const perio = await screen.findByTestId('feature-dental.perio.3d');
    await userEvent.click(within(perio).getByRole('button', { name: 'Override' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('radio', { name: 'On' }));
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Pilot');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(flagsApi.setFeatureOverride).toHaveBeenCalledWith('t1', 'dental.perio.3d', expect.objectContaining({ enabled: true, reason: 'Pilot', ends_at: expect.any(String) })));
    await waitFor(() => expect(api.features).toHaveBeenCalledTimes(2));
  });

  it('removes a live override with a reason', async () => {
    vi.mocked(flagsApi.removeFeatureOverride).mockResolvedValue(undefined);
    renderPage(<FeaturesTab tenantId="t1" />);
    const reports = await screen.findByTestId('feature-core.reports');
    await userEvent.click(within(reports).getByRole('button', { name: 'Remove override' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Pilot over');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove override' }));
    await waitFor(() => expect(flagsApi.removeFeatureOverride).toHaveBeenCalledWith('t1', 'core.reports', 'Pilot over'));
  });

  it('shows no override buttons to a role without features:write', async () => {
    renderPage(<FeaturesTab tenantId="t1" />, { admin: support });
    await screen.findByTestId('feature-core.reports');
    expect(screen.queryByRole('button', { name: 'Override' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove override' })).toBeNull();
  });
});
