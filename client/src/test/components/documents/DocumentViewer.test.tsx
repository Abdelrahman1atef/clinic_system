import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { switchLanguage } from '../../setup';
import { renderPage } from '../../render';
import { adminUser, receptionistUser } from '../../mocks/api';
import { DocumentViewer } from '../../../components/documents/DocumentViewer';
import * as documentsApi from '../../../api/documents';
import { ApiError } from '../../../api/client';

vi.mock('../../../api/documents');

const baseDoc = (over: Partial<documentsApi.DocumentDto> = {}): documentsApi.DocumentDto => ({
  id: 'd1',
  patient_id: 'p1',
  branch_id: 'b1',
  encounter_id: null,
  uploaded_by: 'u1',
  file_name: 'a.jpg',
  file_size: 2048,
  mime_type: 'image/jpeg',
  category: 'xray',
  title: null,
  description: null,
  tooth_numbers: [14],
  is_private: false,
  archived_at: null,
  archived_by: null,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  uploader: { id: 'u1', first_name: 'Admin', last_name: 'User', first_name_ar: null, last_name_ar: null },
  archiver: null,
  encounter: null,
  previewable: true,
  ...over,
});

describe('<DocumentViewer>', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    URL.createObjectURL = vi.fn(() => 'blob:preview-url');
    URL.revokeObjectURL = vi.fn();
  });

  it('renders an <img> for a JPEG document from the object URL', async () => {
    vi.mocked(documentsApi.get).mockResolvedValue(baseDoc());
    vi.mocked(documentsApi.fetchFile).mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }));

    renderPage(<DocumentViewer documentId="d1" onClose={() => undefined} />, { user: adminUser });

    await waitFor(() => expect(screen.getByRole('img')).toHaveAttribute('src', 'blob:preview-url'));
    expect(URL.createObjectURL).toHaveBeenCalled();
  });

  it('renders an <iframe> for a PDF document', async () => {
    vi.mocked(documentsApi.get).mockResolvedValue(baseDoc({ mime_type: 'application/pdf', file_name: 'a.pdf' }));
    vi.mocked(documentsApi.fetchFile).mockResolvedValue(new Blob(['x'], { type: 'application/pdf' }));

    renderPage(<DocumentViewer documentId="d1" onClose={() => undefined} />, { user: adminUser });

    await waitFor(() => expect(document.querySelector('iframe')).toHaveAttribute('src', 'blob:preview-url'));
  });

  it('shows not-previewable notice + Download for TIFF/DICOM, without fetching a preview blob', async () => {
    vi.mocked(documentsApi.get).mockResolvedValue(baseDoc({ mime_type: 'image/tiff', file_name: 'a.tif', previewable: false }));

    renderPage(<DocumentViewer documentId="d1" onClose={() => undefined} />, { user: adminUser });

    await waitFor(() => expect(screen.getByText('This file type cannot be previewed. Download it to view.')).toBeInTheDocument());
    expect(documentsApi.fetchFile).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
  });

  it('shows details: category, size, uploader, teeth and no private/archived badges when neither applies', async () => {
    vi.mocked(documentsApi.get).mockResolvedValue(baseDoc({ mime_type: 'image/tiff', previewable: false }));

    renderPage(<DocumentViewer documentId="d1" onClose={() => undefined} labelMode="universal" />, { user: adminUser });

    await waitFor(() => expect(screen.getByText('X-ray')).toBeInTheDocument());
    expect(screen.getByText(/2 KB/)).toBeInTheDocument();
    expect(screen.getByText(/Admin User/)).toBeInTheDocument();
    expect(screen.getByText('14')).toBeInTheDocument();
    expect(screen.queryByText('Private')).toBeNull();
    expect(screen.queryByText('Archived')).toBeNull();
  });

  it('shows private/archived badges when set', async () => {
    vi.mocked(documentsApi.get).mockResolvedValue(
      baseDoc({ mime_type: 'image/tiff', previewable: false, is_private: true, archived_at: new Date().toISOString() })
    );

    renderPage(<DocumentViewer documentId="d1" onClose={() => undefined} />, { user: adminUser });

    await waitFor(() => expect(screen.getByText('Private')).toBeInTheDocument());
    expect(screen.getByText('Archived')).toBeInTheDocument();
  });

  it('Download fetches the blob and clicks a temporary anchor with download=file_name', async () => {
    vi.mocked(documentsApi.get).mockResolvedValue(baseDoc({ mime_type: 'image/tiff', previewable: false, file_name: 'scan.tif' }));
    vi.mocked(documentsApi.fetchFile).mockResolvedValue(new Blob(['x'], { type: 'image/tiff' }));

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    renderPage(<DocumentViewer documentId="d1" onClose={() => undefined} />, { user: adminUser });

    await waitFor(() => expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument());
    screen.getByRole('button', { name: 'Download' }).click();

    await waitFor(() => expect(documentsApi.fetchFile).toHaveBeenCalledWith('d1', {}));
    await waitFor(() => expect(clickSpy).toHaveBeenCalled());
    clickSpy.mockRestore();
  });

  it('revokes the object URL on close/unmount', async () => {
    vi.mocked(documentsApi.get).mockResolvedValue(baseDoc());
    vi.mocked(documentsApi.fetchFile).mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }));

    const { unmount } = renderPage(<DocumentViewer documentId="d1" onClose={() => undefined} />, { user: adminUser });

    await waitFor(() => expect(screen.getByRole('img')).toBeInTheDocument());
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview-url');
  });

  it('shows the translated error when loading the document fails', async () => {
    vi.mocked(documentsApi.get).mockRejectedValue(new ApiError(500, 'Could not load the document'));

    renderPage(<DocumentViewer documentId="d1" onClose={() => undefined} />, { user: adminUser });

    await waitFor(() => expect(screen.getByText('Could not load the document')).toBeInTheDocument());
  });

  it('says the document is not available when it is gone (404, 015)', async () => {
    vi.mocked(documentsApi.get).mockRejectedValue(new ApiError(404, 'Document not found'));

    renderPage(<DocumentViewer documentId="d1" onClose={() => undefined} />, { user: adminUser });

    expect(await screen.findByText('This document is not available.')).toBeInTheDocument();
  });

  it('does not show Edit/Archive actions for a receptionist (upload-only, no read)', async () => {
    vi.mocked(documentsApi.get).mockResolvedValue(baseDoc({ mime_type: 'image/tiff', previewable: false }));

    renderPage(<DocumentViewer documentId="d1" onClose={() => undefined} />, { user: receptionistUser });

    await waitFor(() => expect(screen.getByText('X-ray')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Archive' })).toBeNull();
  });

  it('archives at once with an Undo toast, and Undo restores (015 R16)', async () => {
    const user = (await import('@testing-library/user-event')).default.setup();
    const onChanged = vi.fn();
    vi.mocked(documentsApi.get).mockResolvedValue(baseDoc());
    vi.mocked(documentsApi.fetchFile).mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }));
    vi.mocked(documentsApi.archive).mockResolvedValue(baseDoc({ archived_at: new Date().toISOString() }));
    vi.mocked(documentsApi.restore).mockResolvedValue(baseDoc());
    renderPage(<DocumentViewer documentId="d1" onClose={() => undefined} onChanged={onChanged} />, { user: adminUser });
    await user.click(await screen.findByRole('button', { name: 'Archive' }));
    expect(documentsApi.archive).toHaveBeenCalledWith('d1');
    expect(await screen.findByText('a.jpg archived')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(documentsApi.restore).toHaveBeenCalledWith('d1'));
    expect(onChanged).toHaveBeenCalledTimes(2);
  });

  it('shows the reason when Undo is refused (409)', async () => {
    const user = (await import('@testing-library/user-event')).default.setup();
    vi.mocked(documentsApi.get).mockResolvedValue(baseDoc());
    vi.mocked(documentsApi.fetchFile).mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }));
    vi.mocked(documentsApi.archive).mockResolvedValue(baseDoc({ archived_at: new Date().toISOString() }));
    vi.mocked(documentsApi.restore).mockRejectedValue(new ApiError(409, 'Already restored'));
    renderPage(<DocumentViewer documentId="d1" onClose={() => undefined} />, { user: adminUser });
    await user.click(await screen.findByRole('button', { name: 'Archive' }));
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Already restored')).toBeInTheDocument();
  });

  // ---- 014 US5 (S012-5) — Previous / Next through the list ---------------------------------------------
  const openAt = async (id: string, onNavigate = vi.fn()) => {
    vi.mocked(documentsApi.get).mockResolvedValue(baseDoc({ id, mime_type: 'application/dicom', file_name: `${id}.dcm` }));
    renderPage(<DocumentViewer documentId={id} siblings={['d1', 'd2', 'd3']} onNavigate={onNavigate} onClose={() => undefined} />, { user: adminUser });
    await screen.findByText(`${id}.dcm`);
    return onNavigate;
  };

  it('moves to the next and previous document with the buttons and the arrow keys', async () => {
    const onNavigate = await openAt('d2');
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(onNavigate).toHaveBeenLastCalledWith('d3');
    await userEvent.keyboard('{ArrowLeft}');
    expect(onNavigate).toHaveBeenLastCalledWith('d1');
    await userEvent.keyboard('{ArrowRight}');
    expect(onNavigate).toHaveBeenLastCalledWith('d3');
  });

  it('stops at the ends of the list', async () => {
    await openAt('d1');
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
  });

  it('mirrors the arrow keys in Arabic', async () => {
    await switchLanguage('ar');
    const onNavigate = await openAt('d2');
    await userEvent.keyboard('{ArrowRight}');
    expect(onNavigate).toHaveBeenLastCalledWith('d1');
  });
});
