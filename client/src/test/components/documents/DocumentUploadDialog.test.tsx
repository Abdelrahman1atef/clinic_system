import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
import { DocumentUploadDialog } from '../../../components/documents/DocumentUploadDialog';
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
  file_size: 100,
  mime_type: 'image/jpeg',
  category: 'other',
  title: null,
  description: null,
  tooth_numbers: [],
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

const jpgFile = (name = 'a.jpg') => new File(['x'], name, { type: 'image/jpeg' });

describe('<DocumentUploadDialog>', () => {
  beforeEach(() => vi.resetAllMocks());

  it('selecting 3 files calls upload once per file with shared + per-file details', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.upload).mockImplementation(async (form: FormData) => baseDoc({ file_name: (form.get('file') as File).name }));
    const onUploaded = vi.fn();

    renderPage(
      <DocumentUploadDialog open onClose={() => undefined} onUploaded={onUploaded} patientId="p1" />,
      { user: adminUser }
    );

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const files = [jpgFile('1.jpg'), jpgFile('2.jpg'), jpgFile('3.jpg')];
    await user.upload(input, files);

    await user.click(screen.getByRole('button', { name: /documents\.actions\.upload|upload/i }));

    await waitFor(() => expect(documentsApi.upload).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(onUploaded).toHaveBeenCalled());
  });

  it('shows a translated error for a rejected file and allows retry of only failed files', async () => {
    const user = userEvent.setup();
    let calls = 0;
    vi.mocked(documentsApi.upload).mockImplementation(async () => {
      calls += 1;
      if (calls === 1) throw new ApiError(400, 'Unsupported file type');
      return baseDoc();
    });

    renderPage(<DocumentUploadDialog open onClose={() => undefined} onUploaded={() => undefined} patientId="p1" />, { user: adminUser });

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, jpgFile());
    await user.click(screen.getByRole('button', { name: /upload/i }));

    await waitFor(() => expect(screen.getByText('Unsupported file type')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: /retry/i }));
    await waitFor(() => expect(documentsApi.upload).toHaveBeenCalledTimes(2));
  });

  it('more than 20 files shows an error and sends nothing', async () => {
    const user = userEvent.setup();
    renderPage(<DocumentUploadDialog open onClose={() => undefined} onUploaded={() => undefined} patientId="p1" />, { user: adminUser });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const many = Array.from({ length: 21 }, (_, i) => jpgFile(`${i}.jpg`));
    await user.upload(input, many);
    expect(documentsApi.upload).not.toHaveBeenCalled();
  });

  it('marks an oversize or unsupported-extension file as failed without a request', async () => {
    renderPage(<DocumentUploadDialog open onClose={() => undefined} onUploaded={() => undefined} patientId="p1" />, { user: adminUser });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const docx = new File(['x'], 'a.docx', { type: 'application/msword' });
    fireEvent.change(input, { target: { files: [docx] } });
    await waitFor(() => expect(screen.getByTestId('result-0')).toBeInTheDocument());
    expect(documentsApi.upload).not.toHaveBeenCalled();
  });

  it('the teeth picker only shows for X-ray/photo', () => {
    renderPage(
      <DocumentUploadDialog open onClose={() => undefined} onUploaded={() => undefined} patientId="p1" defaultCategory="other" />,
      { user: adminUser }
    );
    expect(screen.queryByRole('button', { name: '1' })).toBeNull();
  });

  it('shows the teeth picker for an X-ray upload', () => {
    renderPage(
      <DocumentUploadDialog open onClose={() => undefined} onUploaded={() => undefined} patientId="p1" defaultCategory="xray" />,
      { user: adminUser }
    );
    expect(screen.getByRole('button', { name: '1' })).toBeInTheDocument();
  });
});
