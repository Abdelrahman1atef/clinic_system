import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { PatientHubHeader } from '../../../../components/patients/hub/PatientHubHeader';
import * as imagesApi from '../../../../api/images';
import { clearImageCache } from '../../../../components/imageStore';
import { renderPage } from '../../../render';
import { switchLanguage } from '../../../setup';
import { PATIENT, summaryFor } from './fixtures';

vi.mock('../../../../api/images', () => ({ fetchImage: vi.fn() }));

const renderHeader = (patient = PATIENT) =>
  renderPage(
    <PatientHubHeader
      summary={summaryFor({ patient, coverage: null })}
      actions={[]}
      onOpenAppointment={vi.fn()}
      onOpenPerio={vi.fn()}
      onOpenCoverage={vi.fn()}
    />,
    { route: '/patients/p1', path: '/patients/:id' }
  );

/**
 * 021 US18 (FR-001, FR-114): the hub's pinned header shows the patient card's fields — the photo (initials without
 * one), the nationality, the national ID and the file type.
 */
describe('<PatientHubHeader> — patient card fields', () => {
  beforeEach(() => {
    clearImageCache();
    vi.mocked(imagesApi.fetchImage).mockReset().mockResolvedValue(new Blob(['img'], { type: 'image/jpeg' }));
    URL.createObjectURL = vi.fn(() => 'blob:sara');
    URL.revokeObjectURL = vi.fn();
  });

  it('shows the photo, the nationality, the national ID and the file type', async () => {
    renderHeader({ ...PATIENT, photo_url: '/patients/p1/photo?v=aaa', nationality: 'SA', national_id: '1098765432' });
    await waitFor(() => expect(screen.getByRole('img', { name: 'Sara Ali' })).toHaveAttribute('src', 'blob:sara'));
    expect(imagesApi.fetchImage).toHaveBeenCalledWith('/patients/p1/photo?v=aaa');
    expect(screen.getByText('Saudi Arabia')).toBeInTheDocument();
    expect(screen.getByText(/1098765432/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'File type: Cash' })).toBeInTheDocument();
  });

  it('shows the initials without a photo when no gender is recorded, and the Arabic country name in Arabic', async () => {
    await switchLanguage('ar');
    renderHeader({ ...PATIENT, photo_url: null, gender: null, nationality: 'EG' });
    expect(screen.getByRole('img', { name: 'سارة علي' })).toHaveTextContent('سع');
    expect(screen.getByText('مصر')).toBeInTheDocument();
    expect(imagesApi.fetchImage).not.toHaveBeenCalled();
    await switchLanguage('en');
  });

  // 048 (MVP v1.46 §7 rule 12): the 021 hub had dropped the figure the profile showed since 1a9d0da.
  it('shows the woman figure for a female patient without a photo, in the full and the condensed header', () => {
    const { unmount } = renderHeader({ ...PATIENT, photo_url: null });
    const full = screen.getByRole('img', { name: 'Sara Ali' });
    expect(full.querySelector('svg')).not.toBeNull();
    expect(full.textContent).toBe('');
    unmount();

    renderPage(
      <PatientHubHeader
        summary={summaryFor({ patient: { ...PATIENT, photo_url: null, gender: 'male', first_name: 'Omar', first_name_ar: 'عمر' }, coverage: null })}
        actions={[]}
        condensed
        onOpenAppointment={vi.fn()}
        onOpenPerio={vi.fn()}
        onOpenCoverage={vi.fn()}
      />,
      { route: '/patients/p1', path: '/patients/:id' }
    );
    const condensed = screen.getByRole('img', { name: 'Omar Ali' });
    expect(condensed.querySelector('svg')).not.toBeNull();
    expect(condensed.textContent).toBe('');
    expect(imagesApi.fetchImage).not.toHaveBeenCalled();
  });

  // Smoke walk 1: the Arabic name floated to the far end of the name column (a whole line set right to left).
  it('keeps the Arabic name under the English one — only the name itself runs right to left', () => {
    renderHeader();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sara Ali');
    const arabic = screen.getByText('سارة علي');
    expect(arabic.tagName).toBe('SPAN');
    expect(arabic).toHaveAttribute('dir', 'rtl');
    expect(arabic).toHaveAttribute('lang', 'ar');
    expect(arabic.parentElement).not.toHaveAttribute('dir');
  });

  it('reads the Arabic name first in Arabic, the English one under it (English when there is no Arabic name)', async () => {
    await switchLanguage('ar');
    const { unmount } = renderHeader({ ...PATIENT, photo_url: null });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('سارة علي');
    const english = screen.getByText('Sara Ali');
    expect(english).toHaveAttribute('lang', 'en');
    expect(english).toHaveAttribute('dir', 'ltr');
    unmount();
    renderHeader({ ...PATIENT, photo_url: null, first_name_ar: null, last_name_ar: null });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sara Ali');
    await switchLanguage('en');
  });
});
