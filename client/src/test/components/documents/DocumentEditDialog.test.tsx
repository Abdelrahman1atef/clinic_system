import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
import { DocumentEditDialog } from '../../../components/documents/DocumentEditDialog';
import * as documentsApi from '../../../api/documents';

// The visit picker lists the patient's visits — keep it off the network (a plain function survives resetAllMocks).
vi.mock('../../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/encounters')>();
  return { ...actual, list: async () => ({ items: [], total: 0, skip: 0, take: 20 }) };
});
vi.mock('../../../api/documents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/documents')>();
  return { ...actual, update: vi.fn() };
});

const doc = (over: Partial<documentsApi.DocumentDto> = {}): documentsApi.DocumentDto => ({
  id: 'd1',
  patient_id: 'p1',
  branch_id: 'b1',
  encounter_id: null,
  uploaded_by: 'u1',
  file_name: 'a.jpg',
  file_size: 100,
  mime_type: 'image/jpeg',
  category: 'xray',
  title: 'My X-ray',
  description: null,
  tooth_numbers: [14],
  is_private: false,
  archived_at: null,
  archived_by: null,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  uploader: { id: 'u1', first_name: 'A', last_name: 'B', first_name_ar: null, last_name_ar: null },
  archiver: null,
  encounter: null,
  previewable: true,
  ...over,
});

describe('<DocumentEditDialog>', () => {
  beforeEach(() => vi.resetAllMocks());

  it('pre-fills fields from the document and saves the changes', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.update).mockResolvedValue(doc({ title: 'Updated' }));
    const onSaved = vi.fn();

    renderPage(<DocumentEditDialog open document={doc()} onClose={() => undefined} onSaved={onSaved} />, { user: adminUser });

    expect(screen.getByDisplayValue('My X-ray')).toBeInTheDocument();
    const titleInput = screen.getByDisplayValue('My X-ray');
    await user.clear(titleInput);
    await user.type(titleInput, 'Updated');

    await user.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(documentsApi.update).toHaveBeenCalledWith('d1', expect.objectContaining({ title: 'Updated' })));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it('shows the teeth picker for X-ray/photo and clears it when switching to another category', async () => {
    const user = userEvent.setup();
    renderPage(<DocumentEditDialog open document={doc()} onClose={() => undefined} onSaved={() => undefined} />, { user: adminUser });
    expect(screen.getByRole('button', { name: '14' })).toBeInTheDocument();

    const select = screen.getAllByRole('combobox')[0];
    await user.selectOptions(select, 'lab_report');
    expect(screen.queryByRole('button', { name: '14' })).toBeNull();
  });
});
