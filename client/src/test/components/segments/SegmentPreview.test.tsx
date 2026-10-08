import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { switchLanguage, t } from '../../setup';
import SegmentPreview from '../../../components/segments/SegmentPreview';
import type * as segmentsApi from '../../../api/segments';
import { PREVIEW } from './fixtures';

const renderPreview = (preview: segmentsApi.Preview | null, loading = false) =>
  render(
    <MemoryRouter>
      <SegmentPreview preview={preview} loading={loading} />
    </MemoryRouter>
  );

/** 024 T016 (contracts/ui.md `SegmentPreview`): counts, marketing reach per channel, the first patients. */
describe('<SegmentPreview>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('shows the count and how many may receive marketing on each channel', () => {
    renderPreview(PREVIEW);
    const card = (label: string) => screen.getByText(label).parentElement!;
    expect(within(card(t('segments.preview.patients'))).getByText('342')).toBeInTheDocument();
    expect(within(card(t('segments.preview.agreed'))).getByText('120')).toBeInTheDocument();
    expect(within(card(t('segments.preview.whatsapp'))).getByText('98')).toBeInTheDocument();
    expect(within(card(t('segments.preview.sms'))).getByText('110')).toBeInTheDocument();
    expect(within(card(t('segments.preview.email'))).getByText('40')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(t('segments.patients_count', { count: 342 }));
  });

  it('lists the first patients with a link to each file', () => {
    renderPreview(PREVIEW);
    const first = within(screen.getByTestId('segment-patient-P-00001'));
    expect(first.getByText('Sara Ahmed')).toBeInTheDocument();
    expect(first.getByText('سارة أحمد')).toBeInTheDocument();
    expect(first.getByRole('link', { name: t('segments.preview.open_patient_named', { name: 'Sara Ahmed' }) })).toHaveAttribute('href', '/patients/p1');
    const second = within(screen.getByTestId('segment-patient-P-00002'));
    expect(second.getAllByText('—').length).toBeGreaterThanOrEqual(3);
  });

  it('shows a skeleton while counting and an empty state when nobody matches', () => {
    const { unmount } = renderPreview(null, true);
    expect(screen.getByTestId('segment-preview-loading')).toHaveAttribute('aria-busy', 'true');
    unmount();
    renderPreview({ count: 0, marketing: { opted_in: 0, whatsapp: 0, sms: 0, email: 0 }, sample: [] });
    expect(screen.getByText(t('segments.preview.empty'))).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows the Arabic name first in Arabic', async () => {
    await switchLanguage('ar');
    renderPreview(PREVIEW);
    const first = within(screen.getByTestId('segment-patient-P-00001'));
    expect(first.getByText('سارة أحمد')).toHaveClass('font-medium');
    expect(screen.getByText(t('segments.preview.patients'))).toBeInTheDocument();
  });
});
