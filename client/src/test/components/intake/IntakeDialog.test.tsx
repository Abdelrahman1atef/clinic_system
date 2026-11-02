import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IntakeDialog, type IntakeDialogProps } from '../../../components/intake/IntakeDialog';
import { intakeApi, type IntakeInput } from '../../../api/intake';
import { renderPage } from '../../render';
import { adminUser, makeApiError, receptionistUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';
import { intake } from './fixtures';

vi.mock('../../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/intake')>();
  const fns = { getForAppointment: vi.fn(), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});

const EMPTY: IntakeInput = {
  systolic: null, diastolic: null, pulse: null, respiratory_rate: null, temperature: null, oxygen_saturation: null,
  blood_glucose: null, glucose_timing: null, weight: null, height: null, notes: null,
};

/** The front desk as shipped in v1.15: reads appointments and patients, records intakes, no access to visits. */
const desk = receptionistUser;

const renderDialog = (over: Partial<IntakeDialogProps> = {}, user: typeof adminUser = desk) => {
  const props: IntakeDialogProps = {
    open: true,
    onClose: vi.fn(),
    target: { kind: 'appointment', id: 'a1' },
    patient: { id: 'p1', name: 'Sara Ali' },
    initial: null,
    onSaved: vi.fn(),
    ...over,
  };
  renderPage(<IntakeDialog {...props} />, { user });
  return props;
};

const field = (name: string) => screen.getByLabelText(name);
const save = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Save Changes' }));

/** contracts/ui.md §1 — the intake form (020 US1). */
describe('<IntakeDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(intakeApi.saveForAppointment).mockReset();
    vi.mocked(intakeApi.saveForEncounter).mockReset();
  });

  it('shows the fields in the contract order with their range hints, the pressure pair left-to-right and focus on systolic', async () => {
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: 'Record intake' });
    expect(within(dialog).getByText('Sara Ali')).toBeInTheDocument();
    expect(within(dialog).getAllByRole('textbox').map((el) => el.getAttribute('name'))).toEqual([
      'systolic', 'diastolic', 'pulse', 'respiratory_rate', 'temperature', 'oxygen_saturation', 'blood_glucose', 'weight', 'height', 'notes',
    ]);
    for (const hint of ['50–260 mmHg', '30–160 mmHg', '20–250 bpm', '4–80 breaths/min', '30–45 °C', '50–100 %', '20–800 mg/dL', '0.5–500 kg', '20–260 cm']) {
      expect(within(dialog).getByText(hint)).toBeInTheDocument();
    }
    await waitFor(() => expect(field('Systolic')).toHaveFocus());
    const pair = field('Systolic').closest('[dir="ltr"]') as HTMLElement;
    expect(pair).not.toBeNull();
    expect(within(pair).getByLabelText('Diastolic')).toBeInTheDocument();
    expect(pair).toHaveTextContent('/');
    expect(field('Systolic')).toHaveAttribute('inputmode', 'decimal');
    expect(field('Note')).toHaveAttribute('maxlength', '1000');
  });

  it('shows the body-mass index live from weight and height, and "Not enough data" without both in range', async () => {
    const user = userEvent.setup();
    renderDialog();
    const bmi = () => screen.getByTestId('intake-bmi').textContent;
    expect(bmi()).toBe('Not enough data');
    await user.type(field('Weight'), '74.5');
    expect(bmi()).toBe('Not enough data');
    await user.type(field('Height'), '172');
    expect(bmi()).toBe('25.2');
    await user.clear(field('Height'));
    await user.type(field('Height'), '5');
    expect(bmi()).toBe('Not enough data');
  });

  it('shows the field message for an out-of-range value and sends nothing', async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.type(field('Pulse'), '900');
    await user.type(field('Temperature'), '36.85');
    await save(user);
    expect(await screen.findByText('Pulse must be between 20 and 250')).toBeInTheDocument();
    expect(screen.getByText('Temperature must be between 30 and 45')).toBeInTheDocument();
    expect(field('Pulse')).toHaveAttribute('aria-invalid', 'true');
    expect(intakeApi.saveForAppointment).not.toHaveBeenCalled();
    expect(field('Pulse')).toHaveValue('900');
  });

  it('refuses a diastolic that is not lower than the systolic, and an empty form', async () => {
    const user = userEvent.setup();
    renderDialog();
    await save(user);
    expect(await screen.findByText('Enter at least one value or a note')).toBeInTheDocument();
    expect(intakeApi.saveForAppointment).not.toHaveBeenCalled();

    await user.type(field('Systolic'), '120');
    await user.type(field('Diastolic'), '120');
    await save(user);
    expect(await screen.findByText('Diastolic must be lower than systolic')).toBeInTheDocument();
    expect(screen.queryByText('Enter at least one value or a note')).toBeNull();
    expect(intakeApi.saveForAppointment).not.toHaveBeenCalled();
  });

  it('accepts Arabic-Indic digits and the Arabic decimal separator', async () => {
    const user = userEvent.setup();
    vi.mocked(intakeApi.saveForAppointment).mockResolvedValue(intake());
    renderDialog();
    await user.type(field('Systolic'), '١٢٠');
    await user.type(field('Diastolic'), '٨٠');
    await user.type(field('Temperature'), '٣٦٫٨');
    await save(user);
    await waitFor(() => expect(intakeApi.saveForAppointment).toHaveBeenCalledWith('a1', { ...EMPTY, systolic: 120, diastolic: 80, temperature: 36.8 }));
  });

  it('keeps the timing control disabled until a blood-sugar value is typed, and defaults to Random', async () => {
    const user = userEvent.setup();
    vi.mocked(intakeApi.saveForAppointment).mockResolvedValue(intake());
    renderDialog();
    const fasting = screen.getByRole('radio', { name: 'Fasting' });
    const random = screen.getByRole('radio', { name: 'Random' });
    expect(fasting).toBeDisabled();
    expect(random).toBeDisabled();
    expect(random).toHaveAttribute('aria-checked', 'true');

    await user.type(field('Blood sugar'), '110');
    expect(fasting).toBeEnabled();
    expect(random).toHaveAttribute('aria-checked', 'true');
    await save(user);
    await waitFor(() => expect(intakeApi.saveForAppointment).toHaveBeenCalledWith('a1', { ...EMPTY, blood_glucose: 110, glucose_timing: 'random' }));
  });

  it('sends the chosen timing with the value, and no timing once the value is cleared', async () => {
    const user = userEvent.setup();
    vi.mocked(intakeApi.saveForAppointment).mockResolvedValue(intake());
    renderDialog({ initial: intake() });
    await user.clear(field('Blood sugar'));
    expect(screen.getByRole('radio', { name: 'Fasting' })).toBeDisabled();
    await save(user);
    await waitFor(() => expect(intakeApi.saveForAppointment).toHaveBeenCalledTimes(1));
    expect(vi.mocked(intakeApi.saveForAppointment).mock.calls[0][1]).toMatchObject({ blood_glucose: null, glucose_timing: null, pulse: 72 });
  });

  it('saves through the appointment with null for empty fields, toasts, calls onSaved and closes', async () => {
    const user = userEvent.setup();
    const result = intake({ systolic: null, diastolic: null });
    vi.mocked(intakeApi.saveForAppointment).mockResolvedValue(result);
    const props = renderDialog();
    await user.type(field('Pulse'), '72');
    await user.type(field('Blood sugar'), '110');
    await user.click(screen.getByRole('radio', { name: 'Fasting' }));
    await user.type(field('Note'), '  Calm  ');
    await save(user);

    await waitFor(() => expect(props.onSaved).toHaveBeenCalledWith(result));
    expect(intakeApi.saveForAppointment).toHaveBeenCalledWith('a1', { ...EMPTY, pulse: 72, blood_glucose: 110, glucose_timing: 'fasting', notes: 'Calm' });
    expect(intakeApi.saveForEncounter).not.toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Intake saved')).toBeInTheDocument();
  });

  it('saves through the visit when the target is an encounter, and Enter in a field saves', async () => {
    const user = userEvent.setup();
    vi.mocked(intakeApi.saveForEncounter).mockResolvedValue(intake({ encounter_id: 'e1' }));
    const props = renderDialog({ target: { kind: 'encounter', id: 'e1' } });
    await user.type(field('Pulse'), '72{Enter}');
    await waitFor(() => expect(intakeApi.saveForEncounter).toHaveBeenCalledWith('e1', { ...EMPTY, pulse: 72 }));
    expect(intakeApi.saveForAppointment).not.toHaveBeenCalled();
    await waitFor(() => expect(props.onSaved).toHaveBeenCalled());
  });

  it('shows server field errors on the fields and keeps the typed values', async () => {
    const user = userEvent.setup();
    vi.mocked(intakeApi.saveForAppointment).mockRejectedValue(makeApiError(400, 'Validation failed', { pulse: 'Pulse must be between 20 and 250' }));
    const props = renderDialog();
    await user.type(field('Pulse'), '72');
    await user.type(field('Weight'), '80');
    await save(user);
    expect(await screen.findByText('Pulse must be between 20 and 250')).toBeInTheDocument();
    expect(screen.getByText('Validation failed')).toBeInTheDocument();
    expect(field('Pulse')).toHaveValue('72');
    expect(field('Weight')).toHaveValue('80');
    expect(props.onSaved).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('pre-fills the form from the recorded intake and is titled "Edit intake"', async () => {
    const user = userEvent.setup();
    vi.mocked(intakeApi.saveForAppointment).mockResolvedValue(intake({ weight: 75 }));
    renderDialog({ initial: intake() });
    expect(await screen.findByRole('dialog', { name: 'Edit intake' })).toBeInTheDocument();
    expect(field('Systolic')).toHaveValue('120');
    expect(field('Diastolic')).toHaveValue('80');
    expect(field('Temperature')).toHaveValue('36.8');
    expect(field('Weight')).toHaveValue('74.5');
    expect(field('Note')).toHaveValue('Calm, no complaints');
    expect(screen.getByRole('radio', { name: 'Fasting' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('intake-bmi')).toHaveTextContent('25.2');

    await user.clear(field('Weight'));
    await user.type(field('Weight'), '75');
    await save(user);
    await waitFor(() =>
      expect(intakeApi.saveForAppointment).toHaveBeenCalledWith('a1', {
        systolic: 120, diastolic: 80, pulse: 72, respiratory_rate: 16, temperature: 36.8, oxygen_saturation: 98, blood_glucose: 110,
        glucose_timing: 'fasting', weight: 75, height: 172, notes: 'Calm, no complaints',
        // Audit CLN-04: an edit names the version of the intake it started from.
        expected_updated_at: '2026-10-01T08:15:00.000Z',
      })
    );
  });

  // ---- 020 US4 (FR-013): allergies and chronic conditions one click from the desk --------------------------
  it('links to the patient file in a new tab, so the typed values stay in the dialog', async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.type(field('Pulse'), '72');
    const link = screen.getByRole('link', { name: 'Patient file (allergies, chronic conditions, medications)' });
    expect(link).toHaveAttribute('href', '/patients/p1');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    // The link sits inside the dialog and does not submit or reset the form.
    expect(link.closest('dialog')).not.toBeNull();
    expect(link.closest('form')).toBeNull();
    expect(field('Pulse')).toHaveValue('72');
    expect(intakeApi.saveForAppointment).not.toHaveBeenCalled();
  });

  it('shows no patient file link without patients:read', async () => {
    renderDialog({}, { ...desk, permissions: desk.permissions.filter((p) => p !== 'patients:read') });
    await screen.findByRole('dialog', { name: 'Record intake' });
    expect(screen.queryByRole('link', { name: /Patient file/ })).toBeNull();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderDialog();
    expect(await screen.findByRole('dialog', { name: 'تسجيل القياسات الأولية' })).toBeInTheDocument();
    expect(screen.getByLabelText('النبض')).toBeInTheDocument();
    expect(screen.getByTestId('intake-bmi')).toHaveTextContent('البيانات غير كافية');
  });
});
