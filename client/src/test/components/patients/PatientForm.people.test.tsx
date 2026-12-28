import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import AddPatient from '../../../pages/AddPatient';
import EditPatient from '../../../pages/EditPatient';
import * as patientsApi from '../../../api/patients';
import * as imagesApi from '../../../api/images';
import { clearImageCache } from '../../../components/imageStore';
import { flushRouteCommit, renderPage } from '../../render';
import { makeApiError } from '../../mocks/api';

vi.mock('../../../api/patients');
vi.mock('../../../api/coverage');
vi.mock('../../../api/insurance-companies');
vi.mock('../../../api/images', () => ({ fetchImage: vi.fn() }));
vi.mock('../../../api/clinical-catalog', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/clinical-catalog')>()), patientOptions: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 100 })) }));

const stored: patientsApi.Patient = {
  id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', gender: 'female',
  date_of_birth: '1990-05-01T00:00:00.000Z', nationality: 'SA', photo_url: '/patients/p1/photo?v=aaa', status: 'active',
};

const png = (bytes = 10) => new File([new Uint8Array(bytes)], 'sara.png', { type: 'image/png' });
const pickPhoto = (file: File) => fireEvent.change(screen.getByTestId('patient_photo-input'), { target: { files: [file] } });

const chooseCountry = async (query: string, option: string) => {
  await userEvent.type(screen.getByRole('combobox', { name: 'Nationality' }), query);
  await userEvent.click(await screen.findByRole('option', { name: new RegExp(option) }));
};

/** 021 US18 (FR-115; MVP v1.16 §7 rule 12): the patient form gains *Nationality* (country list EN/AR) and *Photo*. */
describe('patient form — nationality and photo', () => {
  beforeEach(() => {
    clearImageCache();
    vi.mocked(patientsApi.create).mockReset().mockResolvedValue({ ...stored, nationality: 'JO', photo_url: null });
    vi.mocked(patientsApi.duplicates).mockReset().mockResolvedValue([]);
    vi.mocked(patientsApi.get).mockReset().mockResolvedValue(stored);
    vi.mocked(patientsApi.update).mockReset().mockResolvedValue(stored);
    vi.mocked(patientsApi.uploadPhoto).mockReset().mockResolvedValue({ ...stored, photo_url: '/patients/p1/photo?v=bbb' });
    vi.mocked(imagesApi.fetchImage).mockReset().mockResolvedValue(new Blob(['img'], { type: 'image/png' }));
    URL.createObjectURL = vi.fn(() => 'blob:preview');
    URL.revokeObjectURL = vi.fn();
  });

  it('registers the nationality chosen from the list and uploads the chosen photo once the patient exists', async () => {
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', extraRoutes: <Route path="/patients/:id" element={<p>profile page</p>} /> });
    await userEvent.type(screen.getByLabelText(/First Name/), 'Sara');
    await userEvent.type(screen.getByLabelText(/Last Name/), 'Ali');
    await userEvent.type(screen.getByLabelText(/^Phone/), '+966500000001');
    // A registration now needs the two fields the server has always required before it leaves the form.
    fireEvent.change(screen.getByLabelText(/Date of Birth/), { target: { value: '1990-05-01' } });
    await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Gender' })).getByRole('radio', { name: 'Female' }));
    await chooseCountry('jord', 'Jordan');
    expect(screen.getByRole('button', { name: 'Remove Jordan' })).toBeInTheDocument();

    const file = png();
    pickPhoto(file);
    expect(await screen.findByRole('img', { name: 'Photo' })).toHaveAttribute('src', 'blob:preview');
    expect(patientsApi.uploadPhoto).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));
    await waitFor(() => expect(patientsApi.create).toHaveBeenCalledWith(expect.objectContaining({ nationality: 'JO' })));
    await waitFor(() => expect(patientsApi.uploadPhoto).toHaveBeenCalledWith('p1', file));
    // #1020: the register form navigates once the photo is uploaded, and that navigation commits in a transition
    // that an already-flushed act scope can swallow - flush it rather than wait longer for it.
    await flushRouteCommit(() => screen.queryByText('profile page') !== null);
    expect(await screen.findByText('profile page')).toBeInTheDocument();
  });

  it('keeps the new patient when the photo is refused, and says so', async () => {
    vi.mocked(patientsApi.uploadPhoto).mockRejectedValue(makeApiError(422, 'The image must be a JPEG or PNG file'));
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', extraRoutes: <Route path="/patients/:id" element={<p>profile page</p>} /> });
    await userEvent.type(screen.getByLabelText(/First Name/), 'Sara');
    await userEvent.type(screen.getByLabelText(/Last Name/), 'Ali');
    await userEvent.type(screen.getByLabelText(/^Phone/), '+966500000001');
    // A registration now needs the two fields the server has always required before it leaves the form.
    fireEvent.change(screen.getByLabelText(/Date of Birth/), { target: { value: '1990-05-01' } });
    await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Gender' })).getByRole('radio', { name: 'Female' }));
    pickPhoto(png());
    await userEvent.click(screen.getByRole('button', { name: 'Register Patient' }));
    expect(await screen.findByText(/The patient was saved, but the photo was not: The image must be a JPEG or PNG file/)).toBeInTheDocument();
    expect(await screen.findByText('profile page')).toBeInTheDocument();
  });

  it('refuses a photo over 2 MB or of another type before sending it', async () => {
    renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new' });
    pickPhoto(png(2 * 1024 * 1024 + 1));
    expect(await screen.findByText('The photo is larger than 2 MB')).toBeInTheDocument();
    pickPhoto(new File(['GIF89a'], 'sara.gif', { type: 'image/gif' }));
    expect(await screen.findByText('The photo must be a JPEG or PNG image')).toBeInTheDocument();
  });

  it('shows the stored nationality and photo when editing; clearing the nationality sends null, a new photo is uploaded', async () => {
    renderPage(<EditPatient />, { route: '/patients/p1/edit', path: '/patients/:id/edit', extraRoutes: <Route path="/patients/:id" element={<p>profile page</p>} /> });
    const remove = await screen.findByRole('button', { name: 'Remove Saudi Arabia' });
    await waitFor(() => expect(screen.getByRole('img', { name: 'Photo' })).toHaveAttribute('src', 'blob:preview'));
    expect(imagesApi.fetchImage).toHaveBeenCalledWith('/patients/p1/photo?v=aaa');
    expect(screen.getByRole('button', { name: 'Replace photo' })).toBeInTheDocument();

    await userEvent.click(remove);
    const file = png();
    pickPhoto(file);
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(patientsApi.update).toHaveBeenCalledWith('p1', { nationality: null }));
    await waitFor(() => expect(patientsApi.uploadPhoto).toHaveBeenCalledWith('p1', file));
    // #1020: the register form navigates once the photo is uploaded, and that navigation commits in a transition
    // that an already-flushed act scope can swallow - flush it rather than wait longer for it.
    await flushRouteCommit(() => screen.queryByText('profile page') !== null);
    expect(await screen.findByText('profile page')).toBeInTheDocument();
  });
});
