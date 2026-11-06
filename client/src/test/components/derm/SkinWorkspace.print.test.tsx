import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { dermApi, type Consent, type Skin } from '../../../api/derm';
import * as reportEventsApi from '../../../api/report-events';
import { SkinWorkspace } from '../../../components/derm/SkinWorkspace';
import { printPdf } from '../../../components/billing/reportHeaders';
import { ApiError } from '../../../api/client';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/derm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/derm')>();
  return { ...actual, dermApi: { skin: vi.fn(), lesion: vi.fn() } };
});
vi.mock('../../../api/report-events');
vi.mock('../../../components/billing/reportHeaders', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../components/billing/reportHeaders')>()),
  loadOrganizationHeader: vi.fn(async () => null),
  printPdf: vi.fn(async () => undefined),
}));

const consent = (over: Partial<Consent> = {}): Consent => ({
  id: 'c1', patient_id: 'p1', clinical_record: true, teaching: false, publication: false, consented_on: '2026-10-01', verbal: false,
  signed_document_id: null, withdrawn_on: null, recorded_by: null, created_at: '2026-10-01T08:00:00.000Z', allows_photos: true, ...over,
});

const skin = (over: Partial<Skin> = {}): Skin => ({ lesions: [], consent: consent(), counts: { active: 0, flagged: 0, resolved: 0 }, ...over });

const patient = { id: 'p1', patient_number: 'P-1', first_name: 'Sara', last_name: 'Ali' };

/** 062 (FR-051, FR-052): the photo consent print is recorded first and never fails silently. */
describe('<SkinWorkspace> prints', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(dermApi.skin).mockReset().mockResolvedValue(skin());
    vi.mocked(reportEventsApi.recordReportEvent).mockReset().mockResolvedValue(undefined);
    vi.mocked(printPdf).mockReset().mockResolvedValue(undefined);
  });

  it('records the photo_consent event with the consent id before printing the form', async () => {
    renderPage(<SkinWorkspace patient={patient} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Print consent form' }));
    await waitFor(() => expect(printPdf).toHaveBeenCalledTimes(1));
    expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith({ kind: 'photo_consent', patient_id: 'p1', subject_id: 'c1', format: 'pdf' });
    expect(vi.mocked(reportEventsApi.recordReportEvent).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(printPdf).mock.invocationCallOrder[0]);
  });

  it('records the event without a subject when the patient has no consent yet', async () => {
    vi.mocked(dermApi.skin).mockResolvedValue(skin({ consent: null }));
    renderPage(<SkinWorkspace patient={patient} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Print consent form' }));
    await waitFor(() => expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith(expect.objectContaining({ kind: 'photo_consent', patient_id: 'p1', subject_id: undefined })));
  });

  it('shows an error toast with the reference when the form cannot be printed', async () => {
    vi.mocked(printPdf).mockRejectedValue(new ApiError(500, 'boom', {}, undefined, 'ref-skin'));
    renderPage(<SkinWorkspace patient={patient} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Print consent form' }));
    expect(await screen.findByText('Could not produce the report (ref-skin)')).toBeInTheDocument();
  });
});
