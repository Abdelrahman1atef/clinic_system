import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import AddPatient from '../../../pages/AddPatient';
import EditPatient from '../../../pages/EditPatient';
import * as patientsApi from '../../../api/patients';
import { clearImageCache } from '../../../components/imageStore';
import { addDays, localToday } from '../../../utils/date';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/patients');
vi.mock('../../../api/consent');
vi.mock('../../../api/coverage');
vi.mock('../../../api/insurance-companies');
vi.mock('../../../api/images', () => ({ fetchImage: vi.fn() }));
vi.mock('../../../api/clinical-catalog', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/clinical-catalog')>()), patientOptions: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 100 })) }));

const stored: patientsApi.Patient = {
  id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', gender: 'female',
  date_of_birth: '1990-05-01T00:00:00.000Z', photo_url: null, status: 'active',
};

const renderAdd = () =>
  renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', extraRoutes: <Route path="/patients/:id" element={<p>profile page</p>} /> });

const png = () => new File([new Uint8Array(10)], 'omar.png', { type: 'image/png' });

/**
 * 048 (MVP v1.46 §7 `gender` / `date_of_birth` rows, rule 12; the clinic's feedback of 2026-10-27, owner decisions D1–D2):
 * the Male / Female choice carries a man / woman figure, the photo box shows it until a photo is chosen, and a date of
 * birth after today is refused before anything is sent — the browser's calendar offers no later day.
 */
describe('patient form — gender figure and date of birth (048)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    clearImageCache();
    vi.mocked(patientsApi.duplicates).mockReset().mockResolvedValue([]);
    vi.mocked(patientsApi.create).mockReset().mockResolvedValue({ ...stored, id: 'p2' });
    vi.mocked(patientsApi.get).mockReset().mockResolvedValue(stored);
    vi.mocked(patientsApi.update).mockReset().mockResolvedValue(stored);
    URL.createObjectURL = vi.fn(() => 'blob:preview');
    URL.revokeObjectURL = vi.fn();
  });

  it('shows a figure before each gender label and keeps the radio names, in English and Arabic, nothing preselected', async () => {
    const { unmount } = renderAdd();
    const gender = screen.getByRole('radiogroup', { name: 'Gender' });
    for (const name of ['Male', 'Female']) {
      const radio = within(gender).getByRole('radio', { name });
      expect(radio.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      expect(radio).toHaveAttribute('aria-checked', 'false');
    }
    unmount();

    await switchLanguage('ar');
    renderAdd();
    for (const name of ['ذكر', 'أنثى']) expect(screen.getByRole('radio', { name }).querySelector('svg')).not.toBeNull();
    await switchLanguage('en');
  });

  it('turns the photo box from initials into the figure of the gender picked; a chosen photo replaces it', async () => {
    const user = userEvent.setup();
    renderAdd();
    await user.type(screen.getByLabelText(/^First Name/), 'Omar');
    await user.type(screen.getByLabelText(/^Last Name/), 'Ali');
    expect(screen.getByRole('img', { name: 'Omar Ali' })).toHaveTextContent('OA');

    await user.click(screen.getByRole('radio', { name: 'Male' }));
    const man = screen.getByRole('img', { name: 'Omar Ali' });
    expect(man.textContent).toBe('');
    const manFigure = man.querySelector('svg')?.innerHTML;
    expect(manFigure).toBeTruthy();

    await user.click(screen.getByRole('radio', { name: 'Female' }));
    const womanFigure = screen.getByRole('img', { name: 'Omar Ali' }).querySelector('svg')?.innerHTML;
    expect(womanFigure).toBeTruthy();
    expect(womanFigure).not.toBe(manFigure);

    fireEvent.change(screen.getByTestId('patient_photo-input'), { target: { files: [png()] } });
    expect(await screen.findByRole('img', { name: 'Photo' })).toHaveAttribute('src', 'blob:preview');
    expect(screen.queryByRole('img', { name: 'Omar Ali' })).toBeNull();
  });

  it("shows the stored patient's figure on the edit form's photo box when there is no photo", async () => {
    renderPage(<EditPatient />, { route: '/patients/p1/edit', path: '/patients/:id/edit' });
    const box = await screen.findByRole('img', { name: 'Sara Ali' });
    expect(box.querySelector('svg')).not.toBeNull();
    expect(box.textContent).toBe('');
  });

  it("offers no day after today in the date of birth's calendar, on registration and on edit", async () => {
    const { unmount } = renderAdd();
    expect(screen.getByLabelText(/Date of Birth/)).toHaveAttribute('max', localToday());
    unmount();
    renderPage(<EditPatient />, { route: '/patients/p1/edit', path: '/patients/:id/edit' });
    expect(await screen.findByLabelText(/Date of Birth/)).toHaveAttribute('max', localToday());
  });

  it('refuses a date of birth after today on the field, sends nothing and moves focus to it', async () => {
    const user = userEvent.setup();
    renderAdd();
    await user.type(screen.getByLabelText(/^First Name/), 'Omar');
    await user.type(screen.getByLabelText(/^Last Name/), 'Ali');
    await user.type(screen.getByLabelText(/^Phone/), '+966500000002');
    await user.click(screen.getByRole('radio', { name: 'Male' }));
    const dob = screen.getByLabelText(/Date of Birth/);
    fireEvent.change(dob, { target: { value: addDays(localToday(), 1) } });

    await user.click(screen.getByRole('button', { name: 'Register Patient' }));
    expect(await screen.findByText('Date of birth cannot be after today')).toBeInTheDocument();
    expect(dob).toHaveAttribute('aria-invalid', 'true');
    await waitFor(() => expect(dob).toHaveFocus());
    expect(patientsApi.create).not.toHaveBeenCalled();

    // Today itself is fine.
    fireEvent.change(dob, { target: { value: localToday() } });
    await user.click(screen.getByRole('button', { name: 'Register Patient' }));
    await waitFor(() => expect(patientsApi.create).toHaveBeenCalledTimes(1));
  });

  it('refuses a future date on the edit form too (the same check, before the request)', async () => {
    const user = userEvent.setup();
    renderPage(<EditPatient />, { route: '/patients/p1/edit', path: '/patients/:id/edit', extraRoutes: <Route path="/patients/:id" element={<p>profile page</p>} /> });
    const dob = await screen.findByLabelText(/Date of Birth/);
    fireEvent.change(dob, { target: { value: addDays(localToday(), 30) } });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Date of birth cannot be after today')).toBeInTheDocument();
    expect(patientsApi.update).not.toHaveBeenCalled();
  });
});
