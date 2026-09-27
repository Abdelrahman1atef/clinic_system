import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
import { DocumentUploadDialog } from '../../../components/documents/DocumentUploadDialog';
import * as documentsApi from '../../../api/documents';
import { ApiError } from '../../../api/client';
import { localToday } from '../../../utils/date';

// The visit picker lists the patient's visits — keep it off the network (a plain function survives resetAllMocks).
const visits = vi.hoisted(() => ({ items: [] as unknown[] }));
vi.mock('../../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/encounters')>();
  return { ...actual, list: async () => ({ items: visits.items, total: visits.items.length, skip: 0, take: 20 }) };
});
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

  it('retries a file that failed for a transient reason and succeeds (013 B012-5)', async () => {
    const user = userEvent.setup();
    let calls = 0;
    vi.mocked(documentsApi.upload).mockImplementation(async () => {
      calls += 1;
      if (calls === 1) throw new ApiError(503, 'Service unavailable');
      return baseDoc();
    });

    renderPage(<DocumentUploadDialog open onClose={() => undefined} onUploaded={() => undefined} patientId="p1" />, { user: adminUser });

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, jpgFile());
    await user.click(screen.getByRole('button', { name: /upload/i }));

    await waitFor(() => expect(screen.getByText('Service unavailable')).toBeInTheDocument());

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

  // ---- 013 US4 ------------------------------------------------------------------------------------
  const pick = async (user: ReturnType<typeof userEvent.setup>, files: File[]) => {
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, files);
  };

  it('stays open with every result when a file fails — no success toast (B012-1)', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const onClose = vi.fn();
    const onUploaded = vi.fn();
    vi.mocked(documentsApi.upload).mockImplementation(async (form: FormData) => {
      const name = (form.get('file') as File).name;
      if (name === 'scan.jpg') throw new ApiError(400, 'Unsupported file type');
      return baseDoc({ file_name: name });
    });
    renderPage(<DocumentUploadDialog open onClose={onClose} onUploaded={onUploaded} patientId="p1" />, { user: adminUser });
    const big = new File(['x'], 'huge.jpg', { type: 'image/jpeg' });
    Object.defineProperty(big, 'size', { value: 25 * 1024 * 1024 });
    await pick(user, [jpgFile('ok.jpg'), jpgFile('scan.jpg'), big]);
    await user.click(screen.getByRole('button', { name: 'Upload' }));

    await waitFor(() => expect(onUploaded).toHaveBeenCalledTimes(1));
    expect(onUploaded.mock.calls[0][0]).toHaveLength(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('result-0')).toHaveTextContent('Uploaded');
    expect(screen.getByTestId('result-1')).toHaveTextContent('Unsupported file type');
    expect(screen.getByTestId('result-1')).toHaveTextContent('Choose a different file');
    expect(screen.getByTestId('result-2')).toHaveTextContent('Choose a different file');
    expect(screen.queryByRole('button', { name: /retry/i })).toBeNull();
    expect(screen.queryByText(/files uploaded/)).toBeNull();
    expect(documentsApi.upload).toHaveBeenCalledTimes(2);
  });

  it('closes with a confirmation naming the file when everything succeeds (B012-1)', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    vi.mocked(documentsApi.upload).mockResolvedValue(baseDoc({ file_name: 'consent.pdf', title: 'Signed consent', category: 'consent_form' }));
    renderPage(<DocumentUploadDialog open onClose={onClose} onUploaded={() => undefined} patientId="p1" defaultCategory="consent_form" />, { user: adminUser });
    await pick(user, [new File(['%PDF'], 'consent.pdf', { type: 'application/pdf' })]);
    await user.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await screen.findByText('Signed consent uploaded (Consent form)')).toBeInTheDocument();
  });

  it('names the count for several files (B012-1)', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    vi.mocked(documentsApi.upload).mockImplementation(async (form: FormData) => baseDoc({ file_name: (form.get('file') as File).name }));
    renderPage(<DocumentUploadDialog open onClose={onClose} onUploaded={() => undefined} patientId="p1" defaultCategory="photo" />, { user: adminUser });
    await pick(user, [jpgFile('1.jpg'), jpgFile('2.jpg'), jpgFile('3.jpg')]);
    await user.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await screen.findByText('3 files uploaded (Photo)')).toBeInTheDocument();
  });

  it('never sends a file refused by the local check, and offers no retry for it (B012-5)', async () => {
    const user = userEvent.setup({ applyAccept: false });
    renderPage(<DocumentUploadDialog open onClose={() => undefined} onUploaded={() => undefined} patientId="p1" />, { user: adminUser });
    await pick(user, [new File(['x'], 'a.docx', { type: 'application/msword' })]);
    expect(screen.getByTestId('result-0')).toHaveTextContent('Choose a different file');
    expect(screen.queryByRole('button', { name: /retry/i })).toBeNull();
    expect(documentsApi.upload).not.toHaveBeenCalled();
  });

  it('re-sends only the retryable failures (B012-5)', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.upload).mockImplementation(async (form: FormData) => {
      const name = (form.get('file') as File).name;
      if (name === 'net.jpg') throw new ApiError(0, 'Cannot reach the server');
      if (name === 'bad.jpg') throw new ApiError(413, 'File is larger than 20 MB');
      return baseDoc({ file_name: name });
    });
    renderPage(<DocumentUploadDialog open onClose={() => undefined} onUploaded={() => undefined} patientId="p1" />, { user: adminUser });
    await pick(user, [jpgFile('net.jpg'), jpgFile('bad.jpg')]);
    await user.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument());
    vi.mocked(documentsApi.upload).mockClear();
    await user.click(screen.getByRole('button', { name: /retry/i }));
    await waitFor(() => expect(documentsApi.upload).toHaveBeenCalledTimes(1));
    expect((vi.mocked(documentsApi.upload).mock.calls[0][0].get('file') as File).name).toBe('net.jpg');
  });

  // ---- 014 US3 (S012-2) ------------------------------------------------------------------------------
  const visit = (id: string, over: Record<string, unknown> = {}) => ({
    id, encounter_number: `ENC-${id}`, encounter_date: localToday(), status: 'in_progress', chief_complaint: null, follow_up_needed: false, follow_up_date: null,
    patient: { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali' }, provider: null, appointment: null, counts: { diagnoses: 0, procedures: 0 }, created_at: '', updated_at: '', ...over,
  });

  it("preselects the patient's only visit in progress today", async () => {
    visits.items = [visit('e1'), visit('e0', { status: 'completed', encounter_date: '2026-01-01' })];
    renderPage(<DocumentUploadDialog open onClose={() => undefined} onUploaded={() => undefined} patientId="p1" />, { user: adminUser });
    await waitFor(() => expect(screen.getByLabelText('Visit')).toHaveValue('e1'));
    visits.items = [];
  });

  it('keeps No visit when two visits are in progress today', async () => {
    visits.items = [visit('e1'), visit('e2')];
    renderPage(<DocumentUploadDialog open onClose={() => undefined} onUploaded={() => undefined} patientId="p1" />, { user: adminUser });
    await screen.findByRole('option', { name: /ENC-e2/ });
    expect(screen.getByLabelText('Visit')).toHaveValue('');
    visits.items = [];
  });
});
