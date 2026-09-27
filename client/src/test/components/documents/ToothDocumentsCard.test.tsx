import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '../../render';
import { adminUser, doctorUser } from '../../mocks/api';
import { ToothDocumentsCard } from '../../../components/documents/ToothDocumentsCard';
import * as documentsApi from '../../../api/documents';

// The upload dialog's visit picker lists the patient's visits — keep it off the network.
vi.mock('../../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/encounters')>();
  return { ...actual, list: async () => ({ items: [], total: 0, skip: 0, take: 20 }) };
});
vi.mock('../../../api/documents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/documents')>();
  return { ...actual, list: vi.fn(), get: vi.fn(), upload: vi.fn() };
});

const noDocsUser = { ...doctorUser, roles: ['accountant'], permissions: ['patients:read', 'dental_chart:read'] };

const doc = (over: Partial<documentsApi.DocumentDto> = {}): documentsApi.DocumentDto => ({
  id: 'd1',
  patient_id: 'p1',
  branch_id: 'b1',
  encounter_id: null,
  uploaded_by: 'u1',
  file_name: 'xray.jpg',
  file_size: 2048,
  mime_type: 'image/jpeg',
  category: 'xray',
  title: null,
  description: null,
  tooth_numbers: [14],
  is_private: false,
  archived_at: null,
  archived_by: null,
  created_at: new Date('2026-02-01').toISOString(),
  updated_at: new Date('2026-02-01').toISOString(),
  uploader: { id: 'u1', first_name: 'Admin', last_name: 'User', first_name_ar: null, last_name_ar: null },
  archiver: null,
  encounter: null,
  previewable: true,
  ...over,
});

describe('<ToothDocumentsCard>', () => {
  beforeEach(() => vi.resetAllMocks());

  it('lists the tooth\'s documents for readers, calling list with tooth', async () => {
    vi.mocked(documentsApi.list).mockResolvedValue({ items: [doc()], total: 1, skip: 0, take: 20 });

    renderPage(<ToothDocumentsCard patientId="p1" toothNumber={14} labelMode="universal" />, { user: adminUser });

    await waitFor(() =>
      expect(documentsApi.list).toHaveBeenCalledWith('p1', expect.objectContaining({ tooth: 14 }))
    );
    expect(screen.getByText('xray.jpg')).toBeInTheDocument();
  });

  it('Upload X-ray or photo opens the picker, then the dialog pre-set to xray, the tooth and the chosen file (014 S012-13)', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.list).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.upload).mockImplementation(async (form: FormData) => doc({ file_name: (form.get('file') as File).name }));

    renderPage(<ToothDocumentsCard patientId="p1" toothNumber={14} labelMode="universal" />, { user: adminUser });

    await waitFor(() => expect(documentsApi.list).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Upload X-ray or photo' })).toBeInTheDocument();
    const file = new File(['x'], 'photo.jpg', { type: 'image/jpeg' });
    await user.upload(screen.getByTestId('tooth-documents-upload-input'), file);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('radio', { name: 'X-ray' })).toHaveAttribute('aria-checked', 'true');
    expect(within(dialog).getByText('photo.jpg')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Upload' }));

    await waitFor(() => expect(documentsApi.upload).toHaveBeenCalledTimes(1));
    const sentForm = vi.mocked(documentsApi.upload).mock.calls[0][0] as FormData;
    expect(sentForm.getAll('tooth_numbers')).toEqual(['14']);
  });

  it('hidden without documents grants', () => {
    const { container } = renderPage(
      <ToothDocumentsCard patientId="p1" toothNumber={14} labelMode="universal" />,
      { user: noDocsUser }
    );
    expect(container.textContent).toBe('');
    expect(documentsApi.list).not.toHaveBeenCalled();
  });

  it('links uploads to the visit the chart was opened from (013 B012-2)', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.list).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.upload).mockResolvedValue(doc({ id: 'dnew' }));
    renderPage(<ToothDocumentsCard patientId="p1" toothNumber={14} encounterId="e1" />, { user: adminUser });
    await screen.findByRole('button', { name: 'Upload X-ray or photo' });
    await user.upload(screen.getByTestId('tooth-documents-upload-input'), new File(['x'], 'x.jpg', { type: 'image/jpeg' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText('Visit')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(documentsApi.upload).toHaveBeenCalled());
    expect((vi.mocked(documentsApi.upload).mock.calls[0][0] as FormData).get('encounter_id')).toBe('e1');
  });

  it("lists the tooth's documents above the upload action (014 S012-13)", async () => {
    vi.mocked(documentsApi.list).mockResolvedValue({ items: [doc({ id: 'd1', title: 'Bitewing 14' })], total: 1, skip: 0, take: 20 });
    renderPage(<ToothDocumentsCard patientId="p1" toothNumber={14} />, { user: adminUser });
    const item = await screen.findByRole('button', { name: /Bitewing 14/ });
    const upload = screen.getByRole('button', { name: 'Upload X-ray or photo' });
    expect(item.compareDocumentPosition(upload) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
