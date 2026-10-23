import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PatientVisitHistory } from '../../../components/encounters/PatientVisitHistory';
import * as encountersApi from '../../../api/encounters';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

/** Reception walk 2026-10-19: the patient's earlier visits under the patient and visit cards. */
vi.mock('../../../api/encounters');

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

describe('<PatientVisitHistory>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(encountersApi.list).mockReset();
  });

  it('lists the earlier visits without the current one, each opening its visit, and links All visits', async () => {
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [visit('cur'), visit('v1'), visit('v2', { chief_complaint: null, status: 'cancelled' })], total: 3 } as never);
    renderPage(<PatientVisitHistory patientId="p1" currentId="cur" />);
    expect(await screen.findAllByText('Dina Doctor')).toHaveLength(2);
    expect(encountersApi.list).toHaveBeenCalledWith({ patient_id: 'p1', take: 6 });
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/patients/p1?tab=visits', '/encounters/v1', '/encounters/v2']);
    expect(screen.getByText('No complaint recorded')).toBeInTheDocument();
    expect(screen.getAllByText('2 findings · 1 services')).toHaveLength(2);
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
  });

  it('037 (owner decision D1): shows two rows and Show more for the rest, up to five', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [visit('cur'), visit('v1'), visit('v2'), visit('v3'), visit('v4')], total: 5 } as never);
    renderPage(<PatientVisitHistory patientId="p1" currentId="cur" />);
    expect(await screen.findAllByText('Dina Doctor')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Show more (2)' }));
    expect(screen.getAllByText('Dina Doctor')).toHaveLength(4);
    expect(screen.queryByRole('button', { name: /Show more/ })).toBeNull();
  });

  it('037: two earlier visits need no Show more', async () => {
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [visit('cur'), visit('v1'), visit('v2')], total: 3 } as never);
    renderPage(<PatientVisitHistory patientId="p1" currentId="cur" />);
    expect(await screen.findAllByText('Dina Doctor')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Show more/ })).toBeNull();
  });

  it('says when there is no earlier visit', async () => {
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [visit('cur')], total: 1 } as never);
    renderPage(<PatientVisitHistory patientId="p1" currentId="cur" />);
    expect(await screen.findByText('No earlier visits')).toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [], total: 0 } as never);
    renderPage(<PatientVisitHistory patientId="p1" currentId="cur" />);
    expect(await screen.findByText('لا توجد زيارات سابقة')).toBeInTheDocument();
    expect(screen.getByText('الزيارات السابقة')).toBeInTheDocument();
  });
});
