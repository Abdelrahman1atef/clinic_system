import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import QuickPatientDialog from '../../../components/patients/QuickPatientDialog';
import { prefillFromQuery } from '../../../components/patients/form-values';
import * as patientsApi from '../../../api/patients';
import { addDays, localToday } from '../../../utils/date';
import { renderPage } from '../../render';
import { makeApiError } from '../../mocks/api';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/patients', async (orig) => ({ ...(await orig<typeof import('../../../api/patients')>()), create: vi.fn(), duplicates: vi.fn() }));

const created = { id: 'p77', patient_number: 'P-00077', first_name: 'Nora', last_name: 'Nasser', phone: '0500001234', status: 'active' } as patientsApi.Patient;

const renderDialog = (query: string, onCreated = vi.fn()) => {
  renderPage(<QuickPatientDialog open onClose={vi.fn()} query={query} onCreated={onCreated} />);
  return onCreated;
};

describe('<QuickPatientDialog> (015 R11)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(patientsApi.create).mockReset().mockResolvedValue(created);
    vi.mocked(patientsApi.duplicates).mockReset().mockResolvedValue([]);
  });

  it('starts from the query: digits become the phone, words the first and last name', async () => {
    expect(prefillFromQuery('0500 123 456')).toEqual({ first_name: '', last_name: '', phone: '0500 123 456' });
    expect(prefillFromQuery('Nora Al Nasser')).toEqual({ first_name: 'Nora', last_name: 'Al Nasser', phone: '' });
    expect(prefillFromQuery('  ')).toEqual({ first_name: '', last_name: '', phone: '' });
    renderDialog('0500123456');
    expect(await screen.findByLabelText(/^Phone/)).toHaveValue('0500123456');
    expect(screen.getByLabelText(/first name/i)).toHaveValue('');
  });

  it('registers with the branch of the signed-in user and hands the patient back', async () => {
    const onCreated = renderDialog('Nora Nasser');
    await userEvent.type(await screen.findByLabelText(/^Phone/), '0500001234');
    await userEvent.click(screen.getByRole('radio', { name: 'Female' }));
    await userEvent.click(screen.getByRole('button', { name: 'Register patient' }));
    await waitFor(() => expect(patientsApi.create).toHaveBeenCalledWith(expect.objectContaining({ branch_id: 'br1', first_name: 'Nora', last_name: 'Nasser', phone: '0500001234', gender: 'female' })));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(created));
  });

  it('warns about a duplicate and offers Use this patient instead of registering', async () => {
    const match = { id: 'p5', patient_number: 'P-00005', first_name: 'Nora', last_name: 'Nasser', phone: '0500001234', status: 'active' } as patientsApi.DuplicateMatch;
    vi.mocked(patientsApi.duplicates).mockResolvedValue([match]);
    const onCreated = renderDialog('Nora Nasser');
    await userEvent.type(await screen.findByLabelText(/^Phone/), '0500001234');
    await userEvent.click(await screen.findByRole('button', { name: 'Use this patient' }, { timeout: 3000 }));
    expect(patientsApi.duplicates).toHaveBeenCalledWith({ phone: '0500001234', first_name: 'Nora', last_name: 'Nasser' });
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'p5' }));
    expect(patientsApi.create).not.toHaveBeenCalled();
  });

  // 048 (MVP v1.46 §7 `gender` / `date_of_birth` rows; owner decisions D1, D2 and the quick-registration point).
  it('marks the gender required with a figure on each option, and a second click keeps the choice', async () => {
    renderDialog('Nora Nasser');
    const gender = await screen.findByRole('radiogroup', { name: 'Gender' });
    expect(gender).toHaveAttribute('aria-required', 'true');
    const male = within(gender).getByRole('radio', { name: 'Male' });
    expect(male.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(within(gender).getByRole('radio', { name: 'Female' }).querySelector('svg')).not.toBeNull();
    await userEvent.click(male);
    await userEvent.click(male);
    expect(male).toHaveAttribute('aria-checked', 'true');
  });

  it('offers no day after today and refuses a future date of birth before sending anything', async () => {
    renderDialog('Nora Nasser');
    const dob = await screen.findByLabelText(/Date of Birth/);
    expect(dob).toHaveAttribute('max', localToday());
    await userEvent.type(screen.getByLabelText(/^Phone/), '0500001234');
    await userEvent.click(screen.getByRole('radio', { name: 'Female' }));
    fireEvent.change(dob, { target: { value: addDays(localToday(), 1) } });
    await userEvent.click(screen.getByRole('button', { name: 'Register patient' }));
    expect(await screen.findByText('Date of birth cannot be after today')).toBeInTheDocument();
    await waitFor(() => expect(dob).toHaveFocus());
    expect(patientsApi.create).not.toHaveBeenCalled();
  });

  it('shows the server field error and moves focus to that field', async () => {
    vi.mocked(patientsApi.create).mockRejectedValue(makeApiError(400, 'Validation failed', { phone: 'Phone number is not valid' }));
    renderDialog('Nora Nasser');
    await userEvent.type(await screen.findByLabelText(/^Phone/), '12');
    await userEvent.click(screen.getByRole('button', { name: 'Register patient' }));
    expect(await screen.findByText('Phone number is not valid')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText(/^Phone/)).toHaveFocus());
    expect(screen.getByLabelText(/^Phone/)).toHaveAttribute('aria-invalid', 'true');
  });
});
