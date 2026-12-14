import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { ChartTab } from '../../../../components/patients/hub/ChartTab';
import * as careEpisodesApi from '../../../../api/care-episodes';
import { renderPage } from '../../../render';

vi.mock('../../../../components/dental/DentalChartSection', () => ({
  default: ({ responsibilityMode }: { responsibilityMode: string }) => <div data-testid="chart-policy-mode">{responsibilityMode}</div>,
}));
vi.mock('../../../../api/care-episodes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../api/care-episodes')>()),
  policyStatus: vi.fn(),
}));

describe('<ChartTab> responsibility policy', () => {
  beforeEach(() => vi.mocked(careEpisodesApi.policyStatus).mockReset());

  it('uses strict chart capabilities after verifying strict policy', async () => {
    vi.mocked(careEpisodesApi.policyStatus).mockResolvedValue({ strict: true });
    renderPage(<ChartTab patientId="p1" />);

    await waitFor(() => expect(screen.getByTestId('chart-policy-mode')).toHaveTextContent('strict'));
    expect(careEpisodesApi.policyStatus).toHaveBeenCalledOnce();
  });
});
