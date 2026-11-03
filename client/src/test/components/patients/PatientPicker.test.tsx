import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import PatientPicker from '../../../components/patients/PatientPicker';
import * as patientsApi from '../../../api/patients';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/patients', async (orig) => ({ ...(await orig<typeof import('../../../api/patients')>()), search: vi.fn() }));

const nour = { id: 'p9', patient_number: 'P-00009', first_name: 'Nour', last_name: 'Said', phone: '+966500000009', status: 'active' } as patientsApi.Patient;

const Harness = ({ onSubmit, onCreateNew }: { onSubmit: () => void; onCreateNew?: (query: string) => void }) => {
  const [value, setValue] = useState<patientsApi.Patient | null>(null);
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <PatientPicker label="Patient" value={value} onChange={setValue} onCreateNew={onCreateNew} />
      <p>{`selected:${value?.id ?? 'none'}`}</p>
    </form>
  );
};

describe('<PatientPicker> (013 R10)', () => {
  beforeEach(() => vi.mocked(patientsApi.search).mockReset().mockResolvedValue([nour]));

  it('searches on Enter without submitting the surrounding form, then picks and clears', async () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    await userEvent.type(screen.getByRole('searchbox'), 'Nour{enter}');
    expect(patientsApi.search).toHaveBeenCalledWith('Nour');
    expect(onSubmit).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole('option', { name: /Nour Said/ }));
    expect(screen.getByText('selected:p9')).toBeInTheDocument();
    expect(screen.getByText('P-00009 · +966500000009')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByText('selected:none')).toBeInTheDocument();
    expect(screen.getByRole('searchbox')).toBeInTheDocument();
  });

  // Smoke walk 1: the booking dialog showed the English name first in the Arabic interface.
  it('names the patient in Arabic in the Arabic interface (English without an Arabic name)', async () => {
    await switchLanguage('ar');
    vi.mocked(patientsApi.search).mockResolvedValue([{ ...nour, first_name_ar: 'نور', last_name_ar: 'سعيد' }, { ...nour, id: 'p8', first_name: 'Omar', last_name: 'Hasan' }]);
    render(<Harness onSubmit={vi.fn()} />);
    await userEvent.type(screen.getByRole('searchbox'), 'Nour{enter}');
    expect(await screen.findByRole('option', { name: /نور سعيد/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Omar Hasan/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('option', { name: /نور سعيد/ }));
    expect(screen.getByText('نور سعيد')).toBeInTheDocument();
    await switchLanguage('en');
  });

  // Audit CLN-08: two patients of the same name are told apart by file number, phone, age and national ID.
  it('shows file number, phone, age and national ID on each result row', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([{ ...nour, national_id: '1098765432', age: 34 } as patientsApi.Patient]);
    render(<Harness onSubmit={vi.fn()} />);
    await userEvent.type(screen.getByRole('searchbox'), 'Nour{enter}');
    const identity = await screen.findByTestId('picker-identity');
    expect(identity).toHaveTextContent('P-00009');
    expect(identity).toHaveTextContent('+966500000009');
    expect(identity).toHaveTextContent('34y');
    expect(identity).toHaveTextContent('1098765432');
  });

  // Audit CLN-08: a slow answer to an earlier search never replaces the newest one.
  it('keeps only the newest search answer', async () => {
    let releaseFirst: (rows: patientsApi.Patient[]) => void = () => undefined;
    vi.mocked(patientsApi.search)
      .mockImplementationOnce(() => new Promise<patientsApi.Patient[]>((resolve) => { releaseFirst = resolve; }))
      .mockResolvedValueOnce([{ ...nour, id: 'p2', first_name: 'Second', last_name: 'Answer' } as patientsApi.Patient]);
    render(<Harness onSubmit={vi.fn()} />);
    await userEvent.type(screen.getByRole('searchbox'), 'Nou{enter}');
    await userEvent.type(screen.getByRole('searchbox'), 'r{enter}');
    expect(await screen.findByRole('option', { name: /Second Answer/ })).toBeInTheDocument();
    releaseFirst([nour]);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('option', { name: /Nour Said/ })).toBeNull();
    expect(screen.getByRole('option', { name: /Second Answer/ })).toBeInTheDocument();
  });

  // Audit F-012: the booking search finds patients as you type, like the header search - no Search click or Enter needed.
  it('searches while typing after a short pause, once per term, and not for a single character', async () => {
    render(<Harness onSubmit={vi.fn()} />);
    await userEvent.type(screen.getByRole('searchbox'), 'N');
    await new Promise((r) => setTimeout(r, 450));
    expect(patientsApi.search).not.toHaveBeenCalled();
    await userEvent.type(screen.getByRole('searchbox'), 'our');
    expect(await screen.findByRole('option', { name: /Nour Said/ })).toBeInTheDocument();
    expect(patientsApi.search).toHaveBeenCalledTimes(1);
    expect(patientsApi.search).toHaveBeenCalledWith('Nour');
  });

  it('does not repeat the search Enter just made when the pause ends', async () => {
    render(<Harness onSubmit={vi.fn()} />);
    await userEvent.type(screen.getByRole('searchbox'), 'Nour{enter}');
    await screen.findByRole('option', { name: /Nour Said/ });
    await new Promise((r) => setTimeout(r, 450));
    expect(patientsApi.search).toHaveBeenCalledTimes(1);
  });

  it('offers New patient only when onCreateNew is given, with the typed query', async () => {
    const { unmount } = render(<Harness onSubmit={vi.fn()} />);
    await userEvent.type(screen.getByRole('searchbox'), 'Nour{enter}');
    await screen.findByRole('option', { name: /Nour Said/ });
    expect(screen.queryByRole('button', { name: 'New patient' })).toBeNull();
    unmount();

    const onCreateNew = vi.fn();
    render(<Harness onSubmit={vi.fn()} onCreateNew={onCreateNew} />);
    await userEvent.type(screen.getByRole('searchbox'), 'Nour{enter}');
    await screen.findByRole('option', { name: /Nour Said/ });
    await userEvent.click(screen.getByRole('button', { name: 'New patient' }));
    expect(onCreateNew).toHaveBeenCalledWith('Nour');
  });

  it('says so when nothing was found and still offers New patient', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([]);
    const onCreateNew = vi.fn();
    render(<Harness onSubmit={vi.fn()} onCreateNew={onCreateNew} />);
    await userEvent.type(screen.getByRole('searchbox'), 'Zed{enter}');
    expect(await screen.findByText('No patients found')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'New patient' }));
    expect(onCreateNew).toHaveBeenCalledWith('Zed');
  });
});
