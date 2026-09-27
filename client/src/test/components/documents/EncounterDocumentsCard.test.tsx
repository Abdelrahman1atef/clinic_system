import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '../../render';
import { adminUser, doctorUser } from '../../mocks/api';
import { EncounterDocumentsCard } from '../../../components/documents/EncounterDocumentsCard';
import * as documentsApi from '../../../api/documents';

vi.mock('../../../api/documents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/documents')>();
  return { ...actual, list: vi.fn(), get: vi.fn(), upload: vi.fn() };
});

const noDocsUser = { ...doctorUser, roles: ['accountant'], permissions: ['patients:read', 'encounters:read'] };

const doc = (over: Partial<documentsApi.DocumentDto> = {}): documentsApi.DocumentDto => ({
  id: 'd1',
  patient_id: 'p1',
  branch_id: 'b1',
  encounter_id: 'e1',
  uploaded_by: 'u1',
  file_name: 'xray.jpg',
  file_size: 2048,
  mime_type: 'image/jpeg',
  category: 'xray',
  title: null,
  description: null,
  tooth_numbers: [],
  is_private: false,
  archived_at: null,
  archived_by: null,
  created_at: new Date('2026-02-01').toISOString(),
  updated_at: new Date('2026-02-01').toISOString(),
  uploader: { id: 'u1', first_name: 'Admin', last_name: 'User', first_name_ar: null, last_name_ar: null },
  archiver: null,
  encounter: { id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-02-01', status: 'in_progress' },
  previewable: true,
  ...over,
});

describe('<EncounterDocumentsCard>', () => {
  beforeEach(() => vi.resetAllMocks());

  it('lists the visit\'s documents for readers, calling list with the encounter_id', async () => {
    vi.mocked(documentsApi.list).mockResolvedValue({ items: [doc()], total: 1, skip: 0, take: 20 });

    renderPage(
      <EncounterDocumentsCard patientId="p1" encounterId="e1" encounterStatus="in_progress" />,
      { user: adminUser }
    );

    await waitFor(() =>
      expect(documentsApi.list).toHaveBeenCalledWith('p1', expect.objectContaining({ encounter_id: 'e1' }))
    );
    expect(screen.getByText('xray.jpg')).toBeInTheDocument();
  });

  it('Upload pre-links the current visit and hides the visit picker', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.list).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.upload).mockImplementation(async (form: FormData) => doc({ file_name: (form.get('file') as File).name }));

    renderPage(
      <EncounterDocumentsCard patientId="p1" encounterId="e1" encounterStatus="in_progress" />,
      { user: adminUser }
    );

    await waitFor(() => expect(documentsApi.list).toHaveBeenCalled());
    // 014 P5: the Upload button opens the picker; the dialog opens with the chosen file.
    const file = new File(['x'], 'photo.jpg', { type: 'image/jpeg' });
    await user.upload(screen.getByTestId('encounter-documents-upload-input'), file);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText('Visit')).toBeNull();
    expect(within(dialog).getByText('photo.jpg')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Upload' }));

    await waitFor(() => expect(documentsApi.upload).toHaveBeenCalledTimes(1));
    const sentForm = vi.mocked(documentsApi.upload).mock.calls[0][0] as FormData;
    expect(sentForm.get('encounter_id')).toBe('e1');
  });

  it('no Upload button on a cancelled visit', async () => {
    vi.mocked(documentsApi.list).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });

    renderPage(
      <EncounterDocumentsCard patientId="p1" encounterId="e1" encounterStatus="cancelled" />,
      { user: adminUser }
    );

    await waitFor(() => expect(documentsApi.list).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Upload' })).toBeNull();
  });

  it('hidden without documents grants', () => {
    const { container } = renderPage(
      <EncounterDocumentsCard patientId="p1" encounterId="e1" encounterStatus="in_progress" />,
      { user: noDocsUser }
    );
    expect(container.textContent).toBe('');
    expect(documentsApi.list).not.toHaveBeenCalled();
  });
});
