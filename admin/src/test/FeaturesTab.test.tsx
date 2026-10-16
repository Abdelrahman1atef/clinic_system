import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderPage } from './render';
import { switchLanguage } from './setup';
import FeaturesTab from '../components/tenant/FeaturesTab';
import * as api from '../api/tenants';
import type { FeatureRow } from '../api/tenants';

vi.mock('../api/tenants');

const row = (key: string, over: Omit<Partial<FeatureRow>, 'sources'> & { sources?: Partial<FeatureRow['sources']> } = {}): FeatureRow => ({
  key,
  kind: 'tool',
  entitled: true,
  read_only: false,
  ...over,
  sources: { essential: false, plan: true, override: null, override_ends_at: null, specialty: true, flag: true, ...over.sources },
});

/** 028 T038 (§25 P32): the Features tab names the state of each module and the sources behind it. */
describe('<FeaturesTab>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(api.features).mockResolvedValue([
      row('core.patients', { kind: 'essential', sources: { essential: true, plan: false } }),
      row('core.segmentation'),
      row('dental.perio', { kind: 'records', entitled: false, read_only: true, sources: { plan: false } }),
      row('core.reports', { entitled: false, sources: { override: 'off', override_ends_at: '2026-12-01T00:00:00Z', flag: false } }),
      row('dental.chart', { kind: 'records', entitled: false, read_only: true, sources: { specialty: false } }),
    ]);
  });

  it('shows on / read-only / off badges and the source chips', async () => {
    renderPage(<FeaturesTab tenantId="t1" />);
    const patients = await screen.findByTestId('feature-core.patients');
    expect(within(patients).getAllByText('Always on').length).toBeGreaterThan(0);
    expect(within(screen.getByTestId('feature-core.segmentation')).getByText('On')).toBeInTheDocument();
    const perio = screen.getByTestId('feature-dental.perio');
    expect(within(perio).getByText('Read-only')).toBeInTheDocument();
    expect(within(perio).getByText('Not in plan')).toBeInTheDocument();
    const reports = screen.getByTestId('feature-core.reports');
    expect(within(reports).getByText('Off')).toBeInTheDocument();
    expect(within(reports).getByText(/Switched off until/)).toBeInTheDocument();
    expect(within(reports).getByText('Off for everyone')).toBeInTheDocument();
    expect(within(screen.getByTestId('feature-dental.chart')).getByText('Specialty missing')).toBeInTheDocument();
  });

  it('is available in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<FeaturesTab tenantId="t1" />);
    expect(await screen.findByText('الوحدات')).toBeInTheDocument();
    expect(within(screen.getByTestId('feature-dental.perio')).getByText('للقراءة فقط')).toBeInTheDocument();
  });
});
