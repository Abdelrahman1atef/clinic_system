import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '../../render';
import { adminUser, receptionistUser, doctorUser } from '../../mocks/api';
import { PatientDocumentsSection } from '../../../components/documents/PatientDocumentsSection';
import * as documentsApi from '../../../api/documents';

// The edit dialog lists the patient's visits — keep it off the network (a plain function survives resets).
vi.mock('../../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/encounters')>();
  return { ...actual, list: async () => ({ items: [], total: 0, skip: 0, take: 20 }) };
});
vi.mock('../../../api/documents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/documents')>();
  return { ...actual, list: vi.fn(), get: vi.fn(), fetchFile: vi.fn(), update: vi.fn(), archive: vi.fn(), restore: vi.fn() };
});

const noDocsUser = { ...doctorUser, roles: ['accountant'], permissions: ['patients:read'] };

const doc = (over: Partial<documentsApi.DocumentDto> = {}): documentsApi.DocumentDto => ({
  id: 'd1',
  patient_id: 'p1',
  branch_id: 'b1',
  encounter_id: null,
  uploaded_by: 'u1',
  file_name: 'file.pdf',
  file_size: 4096,
  mime_type: 'application/pdf',
  category: 'lab_report',
  title: null,
  description: null,
  tooth_numbers: [],
  is_private: false,
  archived_at: null,
  archived_by: null,
  created_at: new Date('2026-01-05').toISOString(),
  updated_at: new Date('2026-01-05').toISOString(),
  uploader: { id: 'u1', first_name: 'Admin', last_name: 'User', first_name_ar: null, last_name_ar: null },
  archiver: null,
  encounter: null,
  previewable: true,
  ...over,
});

describe('<PatientDocumentsSection>', () => {
  afterEach(() => vi.restoreAllMocks());

  beforeEach(() => vi.resetAllMocks());

  it('readers see the list: title fallback to file name, size, date, uploader, category badge', async () => {
    vi.mocked(documentsApi.list).mockResolvedValue({
      items: [doc(), doc({ id: 'd2', title: 'Blood panel', category: 'lab_report' })],
      total: 2,
      skip: 0,
      take: 20,
    });

    renderPage(<PatientDocumentsSection patientId="p1" />, { user: adminUser });

    await waitFor(() => expect(screen.getByText('file.pdf')).toBeInTheDocument());
    expect(screen.getByText('Blood panel')).toBeInTheDocument();
    expect(screen.getAllByText('Lab report').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Admin User/).length).toBeGreaterThan(0);
  });

  it('category filter calls list with the selected category', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.list).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });

    renderPage(<PatientDocumentsSection patientId="p1" />, { user: adminUser });

    await waitFor(() => expect(documentsApi.list).toHaveBeenCalled());
    const select = screen.getByLabelText('Category');
    await user.selectOptions(select, 'xray');

    await waitFor(() =>
      expect(documentsApi.list).toHaveBeenLastCalledWith(
        'p1',
        expect.objectContaining({ category: 'xray', skip: 0, take: 20 })
      )
    );
  });

  it('pagination calls list with the right skip/take', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.list).mockResolvedValue({
      items: [doc()],
      total: 45,
      skip: 0,
      take: 20,
    });

    renderPage(<PatientDocumentsSection patientId="p1" />, { user: adminUser });
    await waitFor(() => expect(documentsApi.list).toHaveBeenCalled());

    const nextButton = screen.getByRole('button', { name: '2' });
    await user.click(nextButton);

    await waitFor(() =>
      expect(documentsApi.list).toHaveBeenLastCalledWith('p1', expect.objectContaining({ skip: 20, take: 20 }))
    );
  });

  it('a row opens the viewer', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.list).mockResolvedValue({ items: [doc()], total: 1, skip: 0, take: 20 });
    vi.mocked(documentsApi.get).mockResolvedValue(doc({ mime_type: 'image/tiff', previewable: false }));

    renderPage(<PatientDocumentsSection patientId="p1" />, { user: adminUser });

    await waitFor(() => expect(screen.getByText('file.pdf')).toBeInTheDocument());
    await user.click(screen.getByText('file.pdf'));

    await waitFor(() => expect(documentsApi.get).toHaveBeenCalledWith('d1'));
  });

  it('upload-only users see no list and the upload_only_note', async () => {
    renderPage(<PatientDocumentsSection patientId="p1" />, { user: receptionistUser });

    expect(screen.getByText('You can upload documents but not view them.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload' })).toBeInTheDocument();
    expect(documentsApi.list).not.toHaveBeenCalled();
  });

  it('users with neither grant see nothing', () => {
    const { container } = renderPage(<PatientDocumentsSection patientId="p1" />, { user: noDocsUser });
    expect(container.querySelector('section')).toBeNull();
  });

  it('shows the Type and Teeth columns, teeth in the given notation (013 B012-3)', async () => {
    vi.mocked(documentsApi.list).mockResolvedValue({ items: [doc({ mime_type: 'application/pdf', tooth_numbers: [3, 14], category: 'xray' })], total: 1, skip: 0, take: 20 });
    renderPage(<PatientDocumentsSection patientId="p1" labelMode="fdi" />, { user: adminUser });
    expect(await screen.findByRole('columnheader', { name: 'Type' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Teeth' })).toBeInTheDocument();
    expect(screen.getByText('PDF')).toBeInTheDocument();
    expect(screen.getByText('16, 26')).toBeInTheDocument();
  });

  // ---- 014 US5 (S012-4, S012-7) — act on the row ------------------------------------------------------
  it('downloads from the row without opening the viewer', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    vi.mocked(documentsApi.list).mockResolvedValue({ items: [doc({ id: 'd7', title: 'Panoramic' })], total: 1, skip: 0, take: 20 });
    vi.mocked(documentsApi.fetchFile).mockResolvedValue(new Blob(['x']));
    renderPage(<PatientDocumentsSection patientId="p1" />, { user: adminUser });
    await userEvent.click(await screen.findByRole('button', { name: 'Download: Panoramic' }));
    await waitFor(() => expect(documentsApi.fetchFile).toHaveBeenCalledWith('d7', {}));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(documentsApi.get).not.toHaveBeenCalled();
  });

  it('opens Edit from the row for active documents only', async () => {
    vi.mocked(documentsApi.list).mockResolvedValue({
      items: [doc({ id: 'd7', title: 'Panoramic' }), doc({ id: 'd8', title: 'Old scan', archived_at: '2026-01-01T00:00:00.000Z' })],
      total: 2, skip: 0, take: 20,
    });
    renderPage(<PatientDocumentsSection patientId="p1" />, { user: adminUser });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit: Panoramic' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit: Old scan' })).toBeNull();
    expect(documentsApi.get).not.toHaveBeenCalled();
  });

  // ---- 015 US4 (S012-8, S012-9) — row Archive with Undo, row Restore ----------------------------------------------

  it('row Archive archives at once and the toast Undo restores', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.list).mockResolvedValue({ items: [doc({ title: 'Blood panel' })], total: 1, skip: 0, take: 20 });
    vi.mocked(documentsApi.archive).mockResolvedValue(doc({ archived_at: new Date().toISOString() }));
    vi.mocked(documentsApi.restore).mockResolvedValue(doc());

    renderPage(<PatientDocumentsSection patientId="p1" />, { user: adminUser });

    await user.click(await screen.findByRole('button', { name: 'Archive: Blood panel' }));
    expect(documentsApi.archive).toHaveBeenCalledWith('d1');
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(documentsApi.restore).toHaveBeenCalledWith('d1'));
  });

  it('an archived row offers Restore when Show archived is on', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.list).mockResolvedValue({
      items: [doc({ title: 'Old scan', archived_at: new Date().toISOString() })],
      total: 1,
      skip: 0,
      take: 20,
    });
    vi.mocked(documentsApi.restore).mockResolvedValue(doc({ title: 'Old scan' }));

    renderPage(<PatientDocumentsSection patientId="p1" />, { user: adminUser });

    expect(screen.queryByRole('button', { name: 'Archive: Old scan' })).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Restore: Old scan' }));
    await waitFor(() => expect(documentsApi.restore).toHaveBeenCalledWith('d1'));
  });

  it('hides Archive and Restore from someone who neither uploaded the file nor administers', async () => {
    vi.mocked(documentsApi.list).mockResolvedValue({
      items: [doc({ uploaded_by: 'someone-else' }), doc({ id: 'd2', title: 'Gone', uploaded_by: 'someone-else', archived_at: new Date().toISOString() })],
      total: 2,
      skip: 0,
      take: 20,
    });

    renderPage(<PatientDocumentsSection patientId="p1" />, { user: { ...doctorUser, id: 'me' } });

    await screen.findByText('file.pdf');
    expect(screen.queryByRole('button', { name: /^Archive:/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Restore:/ })).toBeNull();
  });
});
