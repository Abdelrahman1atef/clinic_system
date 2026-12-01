import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import { PreVisitPanel } from '../../../components/patients/PreVisitPanel';
import QueueDrawerButton from '../../../layout/QueueDrawerButton';
import { clearImageCache } from '../../../components/imageStore';
import * as appointmentsApi from '../../../api/appointments';
import * as encountersApi from '../../../api/encounters';
import * as patientsApi from '../../../api/patients';
import * as coverageApi from '../../../api/coverage';
import * as insuranceCompaniesApi from '../../../api/insurance-companies';
import * as imagesApi from '../../../api/images';
import { renderPage } from '../../render';
import { doctorUser, receptionistUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';
import { addDays, localToday } from '../../../utils/date';

vi.mock('../../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/appointments')>();
  return { ...actual, today: vi.fn(), visitCategory: vi.fn() };
});
vi.mock('../../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/encounters')>();
  return { ...actual, create: vi.fn() };
});
vi.mock('../../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/patients')>();
  return { ...actual, get: vi.fn(), balance: vi.fn() };
});
vi.mock('../../../api/coverage');
vi.mock('../../../api/insurance-companies');
vi.mock('../../../api/images', () => ({ fetchImage: vi.fn() }));

const PATIENT: patientsApi.Patient = {
  id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', first_name_ar: 'سارة', last_name_ar: 'علي', phone: '+966500000001',
  gender: 'female', date_of_birth: '1990-05-04T00:00:00.000Z', national_id: '1234567890', nationality: 'JO', photo_url: '/patients/p1/photo?v=aaa',
  status: 'active',
};

const yesterday = addDays(localToday(), -1);

const COVERAGE: coverageApi.Coverage = {
  id: 'c1', patient_id: 'p1', file_type: 'insurance', discount_pct: null,
  insurance_company: { id: 'ic1', name: 'Gulf Health', name_ar: 'الخليج الصحية', is_active: true }, insurance_class: 'Gold', policy_number: 'POL-778',
  policy_name: 'Aramco staff', member_number: 'M-55012', card_expiry: yesterday, copay_pct: 20, medication_copay_pct: 10, is_current: true,
  valid_from: '2026-01-01', valid_to: null, recorded_by: { id: 'u3', name: 'Rana Reception', name_ar: null }, status: 'expired', created_at: '2026-01-01T08:00:00.000Z',
};

const CARD: appointmentsApi.TodayCard = {
  appointment: { id: 'a1', appointment_number: 'APT-00001', status: 'checked_in', start_time: '09:00', end_time: '09:30', type: 'follow_up', check_in_time: new Date().toISOString() },
  patient: {
    id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001', alert_flags: { allergies: false, chronic: false, medications: false, no_show: false },
    photo_url: '/patients/p1/photo?v=aaa', nationality: 'JO',
  },
  provider: {
    id: 'u2', name: 'Dina Doctor', name_ar: 'دينا الطبيبة', photo_url: '/users/u2/avatar?v=bbb', specialty: 'Endodontics', default_room: { id: 'r9', name: 'Chair 9' },
  },
  room: { id: 'r1', name: 'Chair 1' },
  encounter: null,
  has_intake: false,
  coverage: { file_type: 'insurance', company: { id: 'ic1', name: 'Gulf Health', name_ar: 'الخليج الصحية' }, status: 'expired' },
  visit_category: 'follow_up',
  follow_ups_since_consultation: 2,
};

const CATEGORY: appointmentsApi.VisitCategoryInfo = {
  category: 'follow_up', anchor: { appointment_id: 'e0', date: '2026-09-20' }, follow_ups_since: 2, last_follow_up_date: '2026-10-09', window_days: 14,
};

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}{location.search}</p>;
};

const region = (name: string) => screen.getByRole('region', { name });
/** The value of a labelled row (`<dt>` label, `<dd>` value) inside a card. */
const valueOf = (container: HTMLElement, label: string) => within(container).getByText(label, { selector: 'dt' }).nextElementSibling as HTMLElement;

const renderPanel = (props: Partial<Parameters<typeof PreVisitPanel>[0]> = {}, user = doctorUser) =>
  renderPage(<PreVisitPanel open patientId="p1" card={CARD} onClose={vi.fn()} {...props} />, {
    route: '/dashboard',
    path: '/dashboard',
    user,
    extraRoutes: (
      <>
        <Route path="/encounters/:id" element={<Where />} />
        <Route path="/patients/:id" element={<Where />} />
        <Route path="/patients/:id/edit" element={<Where />} />
      </>
    ),
  });

/**
 * 021 US18 (FR-113–FR-117; MVP v1.16 §8 rule 19): selecting a waiting-list row (or a search result) opens a pre-visit
 * panel that starts nothing — the patient card, the visit-and-file box and the treating doctor's card — with the
 * actions the user may take.
 */
describe('<PreVisitPanel>', () => {
  beforeEach(() => {
    clearImageCache();
    vi.mocked(patientsApi.get).mockReset().mockResolvedValue(PATIENT);
    vi.mocked(patientsApi.balance).mockReset().mockResolvedValue({ billed: '345.00', paid: '15.00', credits: '0.00', outstanding: '330.00', credit_due: '0.00', insurer_pending: '0.00', currency: 'SAR' });
    vi.mocked(coverageApi.get).mockReset().mockResolvedValue(COVERAGE);
    vi.mocked(coverageApi.history).mockReset().mockResolvedValue([COVERAGE]);
    vi.mocked(insuranceCompaniesApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(appointmentsApi.visitCategory).mockReset().mockResolvedValue(CATEGORY);
    vi.mocked(encountersApi.create).mockReset().mockResolvedValue({ id: 'e9' } as encountersApi.EncounterDetail);
    vi.mocked(imagesApi.fetchImage).mockReset().mockResolvedValue(new Blob(['img'], { type: 'image/png' }));
    URL.createObjectURL = vi.fn(() => 'blob:photo');
    URL.revokeObjectURL = vi.fn();
  });

  it.each([
    { appointment: { ...CARD.appointment, status: 'scheduled' as const, check_in_time: null }, hint: 'The doctor may need to classify this visit after check-in.' },
    { appointment: CARD.appointment, hint: 'The doctor must classify this visit before completing it.' },
  ])('explains pending classification for a $appointment.status appointment', async ({ appointment, hint }) => {
    renderPanel({ card: { ...CARD, appointment, visit_category: 'pending_classification' } });
    const file = await waitFor(() => region('Visit and file'));
    expect(valueOf(file, 'Visit')).toHaveTextContent(hint);
    expect(within(file).queryByText('Pending classification')).toBeNull();
  });

  it.each([
    { category: 'new_consultation' as const, label: 'New visit' },
    { category: 'treatment_session' as const, label: 'Follow-up' },
  ])('shows $label to a provider for $category', async ({ category, label }) => {
    renderPanel({ card: { ...CARD, visit_category: category } });
    const file = await waitFor(() => region('Visit and file'));
    expect(valueOf(file, 'Visit')).toHaveTextContent(label);
    expect(within(file).queryByText('Appointment type at booking')).toBeNull();
  });

  it('shows the patient card, the visit-and-file box and the doctor card, and creates no visit until Open visit', async () => {
    renderPanel();
    expect(await screen.findByRole('dialog', { name: 'Before the visit' })).toBeInTheDocument();

    const patient = await waitFor(() => region('Patient'));
    expect(await within(patient).findByText('Sara Ali')).toBeInTheDocument();
    expect(within(patient).getByText('سارة علي')).toBeInTheDocument();
    expect(valueOf(patient, 'File number')).toHaveTextContent('P-00001');
    expect(valueOf(patient, 'Nationality')).toHaveTextContent('Jordan');
    expect(valueOf(patient, 'National ID')).toHaveTextContent('1234567890');
    expect(valueOf(patient, 'Gender')).toHaveTextContent('Female');
    expect(valueOf(patient, 'Age')).toHaveTextContent(/36 years/);
    expect(valueOf(patient, 'Age')).toHaveTextContent(/1990/);
    expect(valueOf(patient, 'Mobile')).toHaveTextContent('+966500000001');
    await waitFor(() => expect(within(patient).getByRole('img', { name: 'Sara Ali' })).toHaveAttribute('src', 'blob:photo'));
    expect(imagesApi.fetchImage).toHaveBeenCalledWith('/patients/p1/photo?v=aaa');
    // FR-114: the debt has its place once billing (022) exists — nothing of it before.
    expect(screen.queryByText(/debt|balance/i)).toBeNull();

    const file = region('Visit and file');
    expect(within(file).queryByText('Appointment type at booking')).toBeNull();
    expect(valueOf(file, 'Visit')).toHaveTextContent('Follow-up');
    expect(valueOf(file, 'File type')).toHaveTextContent('Insurance');
    expect(valueOf(file, 'Insurance company')).toHaveTextContent('Gulf Health');
    expect(valueOf(file, 'Class')).toHaveTextContent('Gold');
    expect(valueOf(file, 'Policy number')).toHaveTextContent('POL-778');
    expect(valueOf(file, 'Policy name')).toHaveTextContent('Aramco staff');
    expect(valueOf(file, 'Card expiry')).toHaveTextContent(/Expired/);
    expect(valueOf(file, 'Card expiry').querySelector('.text-danger')).not.toBeNull();
    expect(valueOf(file, 'Co-pay (%)')).toHaveTextContent('20%');
    expect(valueOf(file, 'Medication co-pay (%)')).toHaveTextContent('10%');
    expect(valueOf(file, 'Previous follow-ups since the consultation')).toHaveTextContent('2');
    await waitFor(() => expect(valueOf(file, 'Planned follow-up date')).not.toHaveTextContent('—'));
    expect(appointmentsApi.visitCategory).toHaveBeenCalledWith({ patient_id: 'p1', provider_id: 'u2', date: localToday() });

    const doctor = region('Treating doctor');
    expect(within(doctor).getByText('Dina Doctor')).toBeInTheDocument();
    expect(valueOf(doctor, 'Specialty')).toHaveTextContent('Endodontics');
    // The appointment's room first; the doctor's default room when the appointment has none.
    expect(valueOf(doctor, 'Room')).toHaveTextContent('Chair 1');
    await waitFor(() => expect(imagesApi.fetchImage).toHaveBeenCalledWith('/users/u2/avatar?v=bbb'));

    expect(encountersApi.create).not.toHaveBeenCalled();
    await userEvent.click(within(patient).getByRole('button', { name: 'Open visit' }));
    await waitFor(() => expect(encountersApi.create).toHaveBeenCalledWith({ appointment_id: 'a1' }));
    expect(await screen.findByText('target /encounters/e9?from=today')).toBeInTheDocument();
  });

  it('offers the receptionist the patient card and the file box, without Open visit', async () => {
    renderPanel({}, receptionistUser);
    const patient = await waitFor(() => region('Patient'));
    expect(await within(patient).findByText('Sara Ali')).toBeInTheDocument();
    expect(region('Visit and file')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open visit' })).toBeNull();
    expect(within(patient).getByRole('link', { name: 'Open file' })).toHaveAttribute('href', '/patients/p1');
    // The test receptionist may not update patients: no Edit.
    expect(within(patient).queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('opened from another day of the waiting room (reception notes N11/N19), it offers no Open visit', async () => {
    renderPanel({ date: addDays(localToday(), -1) });
    const patient = await waitFor(() => region('Patient'));
    expect(await within(patient).findByText('Sara Ali')).toBeInTheDocument();
    expect(within(patient).getByRole('link', { name: 'Open file' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open visit' })).toBeNull();
  });

  it('opens the visit already in progress instead of starting one', async () => {
    renderPanel({ card: { ...CARD, appointment: { ...CARD.appointment, status: 'in_progress' }, encounter: { id: 'e5', status: 'in_progress', start_time: new Date().toISOString(), follow_up_needed: false, follow_up_date: null } } });
    const patient = await waitFor(() => region('Patient'));
    await userEvent.click(await within(patient).findByRole('button', { name: 'Open visit' }));
    expect(await screen.findByText('target /encounters/e5?from=today')).toBeInTheDocument();
    expect(encountersApi.create).not.toHaveBeenCalled();
  });

  it('opens the insurance details (the coverage dialog) from the file box', async () => {
    renderPanel();
    const file = await waitFor(() => region('Visit and file'));
    await userEvent.click(await within(file).findByRole('button', { name: 'Insurance details' }));
    expect(await screen.findByRole('dialog', { name: 'File type and insurance' })).toBeInTheDocument();
  });

  it('known to have no appointment (card null): the patient card and the file box, Cash without a coverage, no doctor card', async () => {
    vi.mocked(coverageApi.get).mockResolvedValue(null);
    renderPanel({ card: null });
    const patient = await waitFor(() => region('Patient'));
    expect(await within(patient).findByText('Sara Ali')).toBeInTheDocument();
    const file = region('Visit and file');
    await waitFor(() => expect(valueOf(file, 'File type')).toHaveTextContent('Cash'));
    expect(within(file).queryByText('Insurance company', { selector: 'dt' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Treating doctor' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open visit' })).toBeNull();
    expect(appointmentsApi.visitCategory).not.toHaveBeenCalled();
  });

  it('opened without a card (a search result), finds the patient\'s appointment of the day itself (smoke walk 1 D1)', async () => {
    const other = { ...CARD, appointment: { ...CARD.appointment, id: 'a7', status: 'cancelled' as const, start_time: '08:00' }, provider: { ...CARD.provider, id: 'u7', name: 'Omar Ortho' } };
    const elsewhere = { ...CARD, appointment: { ...CARD.appointment, id: 'a8' }, patient: { ...CARD.patient, id: 'p8' } };
    vi.mocked(appointmentsApi.today).mockReset().mockResolvedValue({
      date: localToday(), branch_id: 'br1', holiday: null, providers: [], cards: [elsewhere, other, CARD],
    });
    renderPanel({ card: undefined });
    const doctor = await screen.findByRole('region', { name: 'Treating doctor' });
    expect(within(doctor).getByText('Dina Doctor')).toBeInTheDocument();
    expect(appointmentsApi.today).toHaveBeenCalledWith({ date: localToday() });
    await waitFor(() => expect(appointmentsApi.visitCategory).toHaveBeenCalledWith({ patient_id: 'p1', provider_id: 'u2', date: localToday() }));
    expect(screen.queryByText(/No appointment today/)).toBeNull();
    // Only one read of the patient, however late the appointment arrives.
    expect(patientsApi.get).toHaveBeenCalledTimes(1);
  });

  it('opened without a card, says "No appointment today" when the day has none (cancelled ones do not count)', async () => {
    vi.mocked(appointmentsApi.today).mockReset().mockResolvedValue({
      date: localToday(), branch_id: 'br1', holiday: null, providers: [], cards: [{ ...CARD, appointment: { ...CARD.appointment, status: 'cancelled' } }],
    });
    renderPanel({ card: undefined });
    expect(await screen.findByText(/No appointment today/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Treating doctor' })).toBeNull();
  });

  // 048 (MVP v1.46 §7 rule 12): a female patient without a photo shows the woman figure, where the initials were.
  it('shows the woman figure when the patient has no photo, and reads in Arabic', async () => {
    vi.mocked(patientsApi.get).mockResolvedValue({ ...PATIENT, photo_url: null });
    await switchLanguage('ar');
    renderPanel({ card: { ...CARD, provider: { ...CARD.provider, photo_url: null } } });
    const patient = await waitFor(() => region('المريض'));
    const avatar = await within(patient).findByRole('img', { name: 'سارة علي' });
    expect(avatar.querySelector('svg')).not.toBeNull();
    expect(avatar.textContent).toBe('');
    // Smoke walk 1: the Arabic name first in Arabic, the English one under it.
    expect(within(patient).getAllByText(/^(سارة علي|Sara Ali)$/).map((el) => el.textContent)).toEqual(['سارة علي', 'Sara Ali']);
    expect(valueOf(patient, 'الجنسية')).toHaveTextContent('الأردن');
    expect(imagesApi.fetchImage).not.toHaveBeenCalled();
    await switchLanguage('en');
  });
});

describe('waiting-list panel → pre-visit panel (FR-113)', () => {
  it('opens the pre-visit panel from a row of the waiting list', async () => {
    clearImageCache();
    vi.mocked(appointmentsApi.today).mockReset().mockResolvedValue({
      date: localToday(), branch_id: 'br1', holiday: null, providers: [{ id: 'u2', name: 'Dina Doctor', name_ar: null }], cards: [CARD],
    });
    vi.mocked(patientsApi.get).mockReset().mockResolvedValue(PATIENT);
    vi.mocked(coverageApi.get).mockReset().mockResolvedValue(COVERAGE);
    vi.mocked(appointmentsApi.visitCategory).mockReset().mockResolvedValue(CATEGORY);
    vi.mocked(imagesApi.fetchImage).mockReset().mockResolvedValue(new Blob(['img']));
    renderPage(<QueueDrawerButton />, { route: '/dashboard', path: '/dashboard', user: receptionistUser });
    await userEvent.click(screen.getByRole('button', { name: 'Waiting room' }));
    expect(screen.queryByRole('link', { name: /open today/i })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Table' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Cards' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Sara Ali' }));
    expect(await screen.findByRole('dialog', { name: 'Before the visit' })).toBeInTheDocument();
    expect(encountersApi.create).not.toHaveBeenCalled();
  });

  // 022 US5 (FR-114): the debt has its place on the patient card for a reader of invoices — read once, never for others.
  it('shows the debt on the patient card for a reader of invoices (one balance read); nobody else reads it', async () => {
    const reader = { ...receptionistUser, permissions: [...receptionistUser.permissions, 'invoices:read'], scopes: { ...receptionistUser.scopes, 'invoices:read': 'all' }, organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' } };
    const first = renderPanel({}, reader as typeof doctorUser);
    const patient = await waitFor(() => region('Patient'));
    await waitFor(() => expect(valueOf(patient, 'Outstanding balance')).toHaveTextContent(/330\.00/));
    expect(patientsApi.balance).toHaveBeenCalledTimes(1);
    expect(patientsApi.balance).toHaveBeenCalledWith('p1');
    first.unmount();

    vi.mocked(patientsApi.balance).mockClear();
    renderPanel();
    await within(await waitFor(() => region('Patient'))).findByText('Sara Ali');
    expect(patientsApi.balance).not.toHaveBeenCalled();
    expect(screen.queryByText('Outstanding balance')).toBeNull();
  });
});
