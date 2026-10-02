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

  it('shows the initials without a photo and the Arabic country name in Arabic', async () => {
    await switchLanguage('ar');
    renderHeader({ ...PATIENT, photo_url: null, nationality: 'EG' });
    expect(screen.getByRole('img', { name: 'Sara Ali' })).toHaveTextContent('SA');
    expect(screen.getByText('مصر')).toBeInTheDocument();
    expect(imagesApi.fetchImage).not.toHaveBeenCalled();
    await switchLanguage('en');
  });
});
