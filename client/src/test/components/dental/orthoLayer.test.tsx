import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Odontogram from '../../../components/dental/Odontogram';
import AnatomicalChart from '../../../components/dental/anatomical/AnatomicalChart';
import ToothChart from '../../../components/dental/ToothChart';
import ChartSettingsDialog from '../../../components/dental/ChartSettingsDialog';
import { ToastProvider } from '../../../components/ui/Toast';
import { getPreference, hydratePreferences, resetPreferences } from '../../../preferences/store';
import type { ChartLayer } from '../../../preferences/store';
import type { DentalChart, Tooth } from '../../../api/dental';
import { toothFor } from './fixtures';

const ORTHO: Partial<Tooth> = { ortho_appliance: 'bracket', ortho_drift: 'mesial', ortho_vertical: 'extrusion', ortho_rotated: true };
const teeth = () => [toothFor(8, ORTHO), toothFor(19, { ortho_appliance: 'band', ortho_drift: 'distal', ortho_vertical: 'intrusion' }), toothFor(3)];

const basic = (layers?: readonly ChartLayer[]) =>
  render(<Odontogram teeth={teeth()} selectedToothIds={[]} onSelect={() => {}} labelMode="universal" layers={layers} />).container;
const advanced = (layers?: readonly ChartLayer[]) =>
  render(<AnatomicalChart teeth={teeth()} selectedToothIds={[]} onSelect={() => {}} labelMode="universal" layers={layers} />).container;
const toothOf = (c: HTMLElement, n: number) => c.querySelector(`g[data-tooth-number="${n}"]`) as SVGGElement;

const chart: DentalChart = { id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '2026-10-01T09:00:00.000Z', created_at: '2026-10-01T09:00:00.000Z' };

/** 021 US7 (FR-047, MVP v1.16 §10 rule 22): orthodontic markers are drawn on a layer the user can hide. */
describe('orthodontic layer (021 US7)', () => {
  beforeEach(() => resetPreferences());

  for (const [style, draw] of [['basic', basic], ['advanced', advanced]] as const) {
    it(`${style}: draws bracket or band, drift and vertical arrows and rotation on the ortho layer`, () => {
      const c = draw(['ortho']);
      const eight = toothOf(c, 8);
      expect(eight.querySelector('[data-ortho="bracket"]')).not.toBeNull();
      expect(eight.querySelector('[data-ortho="drift"]')).toHaveAttribute('data-direction', 'mesial');
      expect(eight.querySelector('[data-ortho="vertical"]')).toHaveAttribute('data-direction', 'extrusion');
      expect(eight.querySelector('[data-ortho="rotated"]')).not.toBeNull();
      const nineteen = toothOf(c, 19);
      expect(nineteen.querySelector('[data-ortho="band"]')).not.toBeNull();
      expect(nineteen.querySelector('[data-ortho="drift"]')).toHaveAttribute('data-direction', 'distal');
      expect(nineteen.querySelector('[data-ortho="vertical"]')).toHaveAttribute('data-direction', 'intrusion');
      expect(nineteen.querySelector('[data-ortho="rotated"]')).toBeNull();
      expect(toothOf(c, 3).querySelector('[data-ortho]')).toBeNull();
      for (const key of ['ortho_bracket', 'ortho_band', 'ortho_drift', 'ortho_vertical', 'ortho_rotated']) expect(c.querySelector(`[data-legend="${key}"]`)).not.toBeNull();
    });

    it(`${style}: hides every marker and its legend when the layer is off (scenario 3)`, () => {
      const c = draw([]);
      expect(c.querySelector('[data-ortho]')).toBeNull();
      expect(c.querySelector('[data-legend^="ortho_"]')).toBeNull();
    });
  }

  it('draws the layer by default (the preference starts with it on)', () => {
    expect(basic().querySelector('[data-ortho="bracket"]')).not.toBeNull();
  });

  it('follows the chart_layers preference', async () => {
    hydratePreferences({ chart_layers: [] });
    const { container, unmount } = render(<ToothChart teeth={teeth()} selectedToothIds={[]} onSelect={() => {}} labelMode="universal" />);
    expect(container.querySelector('[data-ortho]')).toBeNull();
    unmount();
    hydratePreferences({ chart_layers: ['ortho'] });
    const again = render(<ToothChart teeth={teeth()} selectedToothIds={[]} onSelect={() => {}} labelMode="universal" />);
    expect(again.container.querySelector('[data-ortho="bracket"]')).not.toBeNull();
  });

  it('switches the layer from the chart settings — for any reader, saved as a preference', async () => {
    const u = userEvent.setup();
    hydratePreferences({});
    render(
      <ToastProvider>
        <ChartSettingsDialog open chart={chart} canWrite={false} onClose={() => {}} onSaved={() => {}} />
      </ToastProvider>,
    );
    // A reader sees the display options, not the chart's own settings.
    expect(screen.queryByLabelText('Chart type')).toBeNull();
    const toggle = screen.getByRole('checkbox', { name: 'Orthodontic markers' });
    expect(toggle).toBeChecked();
    await u.click(toggle);
    await waitFor(() => expect(getPreference('chart_layers')).toEqual([]));
    expect(toggle).not.toBeChecked();
    await u.click(toggle);
    expect(getPreference('chart_layers')).toEqual(['ortho']);
  });

  it('keeps the chart type and notes for users who may write the chart', () => {
    render(
      <ToastProvider>
        <ChartSettingsDialog open chart={chart} canWrite onClose={() => {}} onSaved={() => {}} />
      </ToastProvider>,
    );
    expect(screen.getByLabelText('Chart type')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Orthodontic markers' })).toBeInTheDocument();
  });
});
