import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PatientVisitHistory, type LiveVisit } from '../../../components/encounters/PatientVisitHistory';
import * as encountersApi from '../../../api/encounters';
import { renderPage } from '../../render';
import { adminUser, receptionistUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';

/**
 * Reception walk 2026-10-19: the patient's visits; owner 2026-10-23: a section of the visit's bar listing all of them.
 * 051 (MVP v1.49 §9 rule 16, decision D7): *Visits* — this visit too, first and marked; an upload per visit.
 */
vi.mock('../../../api/encounters');
// The real dialog uploads; here it only shows what it was opened with.
vi.mock('../../../components/documents/DocumentUploadDialog', () => ({
  DocumentUploadDialog: (p: { open: boolean; encounterId?: string; defaultCategory?: string; initialFiles?: File[] }) =>
    p.open ? (
      <div role="dialog" aria-label="upload">
        {`visit=${p.encounterId} category=${p.defaultCategory} files=${(p.initialFiles ?? []).map((f) => f.name).join(',')}`}
      </div>
    ) : null,
}));

const visit = (id: string, over: Partial<encountersApi.EncounterListItem> = {}): encountersApi.EncounterListItem => ({
  id,
  encounter_number: `ENC-${id}`,
  encounter_date: '2026-10-01T00:00:00.000Z',
  status: 'completed',
  chief_complaint: 'Toothache',
  follow_up_needed: false,
  follow_up_date: null,
  patient: { id: 'p1', patient_number: 'P-1', first_name: 'Sara', last_name: 'Ali' },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
  appointment: null,
  counts: { diagnoses: 2, procedures: 1 },
  created_at: '',
  updated_at: '',
  ...over,
});

const visitLinks = () => screen.getAllByRole('link').map((a) => a.getAttribute('href')).filter((href) => href?.startsWith('/encounters/'));

describe('<PatientVisitHistory>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(encountersApi.list).mockReset();
  });

  it('lists every visit — this one first, marked This visit — each opening its visit, and links All visits', async () => {
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [visit('v1'), visit('cur', { status: 'in_progress' }), visit('v2', { chief_complaint: null, status: 'cancelled' })], total: 3 } as never);
    renderPage(<PatientVisitHistory patientId="p1" currentId="cur" />);
    expect(await screen.findAllByText('Dina Doctor')).toHaveLength(3);
    expect(encountersApi.list).toHaveBeenCalledWith({ patient_id: 'p1', take: 20, summary: true });
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/patients/p1?tab=visits', '/encounters/cur', '/encounters/v1', '/encounters/v2']);
    expect(within(screen.getAllByRole('row').slice(1)[0]).getByText('This visit')).toBeInTheDocument();
    expect(screen.getAllByText('This visit')).toHaveLength(1);
    expect(screen.getByText('No complaint recorded')).toBeInTheDocument();
    expect(screen.getAllByText('2 findings · 1 services')).toHaveLength(3);
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
  });

  // #451: the setup's Owner is a provider, and has no name when nobody typed one.
  it('shows a dash for a provider with no name, and says when a visit was reopened rather than by nobody', async () => {
    const nobody = { id: 'u9', first_name: '', last_name: '' };
    vi.mocked(encountersApi.list).mockResolvedValue({
      items: [visit('v1', { provider: nobody, reopened_at: '2026-10-02T09:00:00.000Z', reopened_by_user: nobody })], total: 1,
    } as never);
    renderPage(<PatientVisitHistory patientId="p1" currentId="cur" />);
    const edited = await screen.findByText('Edited after completion');
    expect(within(edited.closest('tr')!).getAllByRole('cell').map((cell) => cell.textContent)[2]).toBe('—');
    expect(edited).toHaveAttribute('title', expect.stringMatching(/^Reopened on /));
  });

  it('shows the recommendation in an older visit row when the paginated list reports it', async () => {
    vi.mocked(encountersApi.list).mockResolvedValue({
      items: [visit('cur'), visit('old', { rest_available: true })], total: 2,
    } as never);
    renderPage(<PatientVisitHistory patientId="p1" currentId="cur" />, { user: {
      ...adminUser, permissions: [...adminUser.permissions, 'visit_documents:read'],
    } });
    await screen.findByText('This visit');
    const row = screen.getAllByRole('row').find((candidate) => candidate.querySelector('a[href="/encounters/old"]'));
    expect(row).toBeTruthy();
    await userEvent.click(within(row!).getByRole('button', { name: 'Documents of visit ENC-old' }));
    expect(await screen.findByRole('menuitem', { name: 'Medical rest recommendation' })).toBeInTheDocument();
  });

  it("a patient's first visit is listed as This visit (it read No earlier visits) and counts 1", async () => {
    const onCount = vi.fn();
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [visit('cur', { status: 'in_progress' })], total: 1 } as never);
    renderPage(<PatientVisitHistory patientId="p1" currentId="cur" onCount={onCount} />);
    expect(await screen.findByText('This visit')).toBeInTheDocument();
    expect(visitLinks()).toEqual(['/encounters/cur']);
    expect(screen.queryByText('No visits yet')).toBeNull();
    await waitFor(() => expect(onCount).toHaveBeenLastCalledWith(1));
  });

  it('owner 2026-10-23: lists every visit and reports their count (051: this one included); Show more fetches the next page', async () => {
    const user = userEvent.setup();
    const onCount = vi.fn();
    vi.mocked(encountersApi.list)
      .mockResolvedValueOnce({ items: [visit('cur'), visit('v1'), visit('v2'), visit('v3'), visit('v4')], total: 7 } as never)
      .mockResolvedValueOnce({ items: [visit('v5'), visit('v6')], total: 7 } as never);
    renderPage(<PatientVisitHistory patientId="p1" currentId="cur" onCount={onCount} />);
    expect(await screen.findAllByText('Dina Doctor')).toHaveLength(5);
    await waitFor(() => expect(onCount).toHaveBeenLastCalledWith(7));
    await user.click(screen.getByRole('button', { name: 'Show more (2)' }));
    expect(await screen.findAllByText('Dina Doctor')).toHaveLength(7);
    expect(encountersApi.list).toHaveBeenLastCalledWith({ patient_id: 'p1', skip: 5, take: 20, summary: true });
    expect(screen.queryByRole('button', { name: /Show more/ })).toBeNull();
  });

  it('says when the patient has no visit the reader may see', async () => {
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [], total: 0 } as never);
    renderPage(<PatientVisitHistory patientId="p1" currentId="cur" />);
    expect(await screen.findByText('No visits yet')).toBeInTheDocument();
  });

  describe('upload per visit (051, spec FR-017)', () => {
    it('files a photo or X-ray to that visit — the upload dialog opens with the visit, category X-ray and the picked file', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.list).mockResolvedValue({ items: [visit('cur', { status: 'in_progress' }), visit('v1')], total: 2 } as never);
      renderPage(<PatientVisitHistory patientId="p1" currentId="cur" />, { user: adminUser });
      const button = await screen.findByRole('button', { name: 'Add photo or X-ray to ENC-v1' });
      expect(within(screen.getAllByRole('row').slice(1)[1]).getByRole('button', { name: 'Add photo or X-ray to ENC-v1' })).toBe(button);
      // The button is beside the row's link, never inside it.
      expect(button.closest('a')).toBeNull();
      const file = new File(['x'], 'pano.jpg', { type: 'image/jpeg' });
      await user.upload(screen.getByTestId('visit-upload-v1-input'), file);
      expect(await screen.findByRole('dialog', { name: 'upload' })).toHaveTextContent('visit=v1 category=xray files=pano.jpg');
    });

    it('offers no upload on a cancelled visit, nor to a user without Documents Upload', async () => {
      vi.mocked(encountersApi.list).mockResolvedValue({ items: [visit('cur', { status: 'in_progress' }), visit('v2', { status: 'cancelled' })], total: 2 } as never);
      const { unmount } = renderPage(<PatientVisitHistory patientId="p1" currentId="cur" />);
      expect(await screen.findByRole('button', { name: 'Add photo or X-ray to ENC-cur' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add photo or X-ray to ENC-v2' })).toBeNull();
      unmount();

      const noUpload = { ...receptionistUser, permissions: receptionistUser.permissions.filter((p) => p !== 'documents:upload') };
      renderPage(<PatientVisitHistory patientId="p1" currentId="cur" />, { user: noUpload });
      expect(await screen.findAllByText('Dina Doctor')).toHaveLength(2);
      expect(screen.queryByRole('button', { name: /Add photo or X-ray/ })).toBeNull();
    });
  });

  it('renders in Arabic as الزيارات', async () => {
    await switchLanguage('ar');
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [], total: 0 } as never);
    renderPage(<PatientVisitHistory patientId="p1" currentId="cur" />);
    expect(await screen.findByText('لا توجد زيارات بعد')).toBeInTheDocument();
    expect(screen.getByText('الزيارات')).toBeInTheDocument();
  });
});

/**
 * Clinic tester note 2026-11-05: this visit's own row showed no complaint and 0 findings and services while the step bar showed 1 and 2 - the list is
 * fetched when the patient changes, so the row stayed as it was when the page opened. The page now passes the visit's saved values (`live`) and the row
 * follows them, with no further request.
 */
describe('<PatientVisitHistory> the visit on screen follows its saved values', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(encountersApi.list).mockReset();
  });

  const Harness = () => {
    const [live, setLive] = useState<LiveVisit>({ chief_complaint: null, status: 'in_progress', diagnoses: 0, procedures: 0 });
    return (
      <>
        <button onClick={() => setLive({ chief_complaint: 'Pain on the left side', status: 'in_progress', diagnoses: 1, procedures: 2 })}>saved</button>
        <button onClick={() => setLive({ chief_complaint: 'Pain on the left side', status: 'completed', diagnoses: 1, procedures: 2 })}>completed</button>
        <PatientVisitHistory patientId="p1" currentId="cur" live={live} />
      </>
    );
  };

  it('shows the complaint, the counts and the status of this visit from the page, while every other row stays as listed - and never asks the server again', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.list).mockResolvedValue({
      items: [visit('cur', { status: 'in_progress', chief_complaint: null, counts: { diagnoses: 0, procedures: 0 } }), visit('v1', { chief_complaint: 'Old toothache', counts: { diagnoses: 3, procedures: 1 } })],
      total: 2,
    } as never);
    renderPage(<Harness />);
    const rows = async () => (await screen.findAllByRole('row')).slice(1).map((row) => row.textContent ?? '');
    expect((await rows())[0]).toContain('No complaint recorded');
    expect((await rows())[0]).toContain('0 findings · 0 services');
    await user.click(screen.getByRole('button', { name: 'saved' }));
    expect((await rows())[0]).toContain('Pain on the left side');
    expect((await rows())[0]).toContain('1 findings · 2 services');
    expect((await rows())[0]).not.toContain('No complaint recorded');
    expect((await rows())[1]).toContain('Old toothache');
    expect((await rows())[1]).toContain('3 findings · 1 services');
    await user.click(screen.getByRole('button', { name: 'completed' }));
    expect(within(screen.getAllByRole('row').slice(1)[0]).getByText('Completed')).toBeInTheDocument();
    expect(within(screen.getAllByRole('row').slice(1)[1]).getByText('Completed')).toBeInTheDocument(); // v1 was listed completed
    expect(encountersApi.list).toHaveBeenCalledTimes(1);
  });

  it('a complaint that was cleared (empty or blank text, not only null) reads "No complaint recorded" - on this visit\'s row and on a listed one', async () => {
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [visit('cur', { status: 'in_progress' }), visit('v1', { chief_complaint: '   ' }), visit('v2', { chief_complaint: '' })], total: 3 } as never);
    renderPage(<PatientVisitHistory patientId="p1" currentId="cur" live={{ chief_complaint: '', status: 'in_progress', diagnoses: 1, procedures: 0 }} />);
    await screen.findAllByText('Dina Doctor');
    expect(screen.getAllByText('No complaint recorded')).toHaveLength(3);
    expect(screen.queryByText('Toothache')).toBeNull(); // the listed complaint of the visit on screen is replaced by the cleared one
  });

  it('without `live` the rows are exactly as the server listed them (the patient hub\'s Visits tab)', async () => {
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [visit('cur', { status: 'in_progress', chief_complaint: 'Listed complaint' })], total: 1 } as never);
    renderPage(<PatientVisitHistory patientId="p1" currentId="cur" />);
    expect(await screen.findByText('Listed complaint')).toBeInTheDocument();
  });

  it('shows diagnoses and permitted excerpts in separate columns', async () => {
    vi.mocked(encountersApi.list).mockResolvedValue({
      items: [
        visit('v1', { summary: { diagnoses: ['Deep caries', 'Pulpitis'], excerpt: 'Pain on the lower right for three days.' } }),
        visit('cur', { status: 'in_progress', summary: { diagnoses: ['Own diagnosis'], excerpt: 'Own notes' } }),
        visit('v2', { summary: { diagnoses: ['Gingivitis'], excerpt: null } }),
        visit('v3'),
      ],
      total: 4,
    } as never);
    renderPage(<PatientVisitHistory patientId="p1" currentId="cur" />);
    expect(await screen.findByRole('cell', { name: 'Deep caries, Pulpitis' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Pain on the lower right for three days.' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Gingivitis' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Own diagnosis' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Own notes' })).toBeInTheDocument();
  });
});
