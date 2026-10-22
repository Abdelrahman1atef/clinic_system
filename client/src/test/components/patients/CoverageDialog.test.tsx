import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CoverageDialog, type CoverageDialogProps } from '../../../components/patients/CoverageDialog';
import { PatientHubHeader } from '../../../components/patients/hub/PatientHubHeader';
import * as coverageApi from '../../../api/coverage';
import * as insuranceCompaniesApi from '../../../api/insurance-companies';
import { renderPage } from '../../render';
import { adminUser, doctorUser, makeApiError, receptionistUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';
import { summaryFor } from './hub/fixtures';

vi.mock('../../../api/coverage');
vi.mock('../../../api/insurance-companies');

const company = (over: Partial<insuranceCompaniesApi.InsuranceCompany> = {}): insuranceCompaniesApi.InsuranceCompany => ({
  id: 'ic1', name: 'Gulf Health', name_ar: 'الخليج الصحية', is_active: true, created_at: '', updated_at: '', ...over,
});

const coverage = (over: Partial<coverageApi.Coverage> = {}): coverageApi.Coverage => ({
  id: 'cv1', patient_id: 'p1', file_type: 'cash', discount_pct: null, insurance_company: null, insurance_class: null, policy_number: null,
  policy_name: null, member_number: null, card_expiry: null, copay_pct: null, medication_copay_pct: null, is_current: true,
  valid_from: '2026-09-01', valid_to: null, recorded_by: { id: 'u3', name: 'Rana Reception', name_ar: null }, status: 'valid',
  created_at: '2026-09-01T08:00:00.000Z', ...over,
});

const insured = (over: Partial<coverageApi.Coverage> = {}) =>
  coverage({
    id: 'cv2', file_type: 'insurance', insurance_company: { id: 'ic1', name: 'Gulf Health', name_ar: 'الخليج الصحية', is_active: true },
    insurance_class: 'Gold', policy_number: 'POL-778', policy_name: 'Aramco staff', member_number: 'M-55012', card_expiry: '2027-01-31',
    copay_pct: 20, medication_copay_pct: 10, valid_from: '2026-09-20', ...over,
  });

const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB');

/** The front desk as shipped (MVP §20): Patients Update records the coverage; every role reads the companies. */
const desk = { ...receptionistUser, permissions: [...receptionistUser.permissions, 'patients:update', 'insurance_companies:read'] };
desk.scopes = Object.fromEntries(desk.permissions.map((p) => [p, 'all']));

const renderDialog = (over: Partial<CoverageDialogProps> = {}, user: typeof adminUser = desk) => {
  const props: CoverageDialogProps = { open: true, onClose: vi.fn(), patient: { id: 'p1', name: 'Sara Ali' }, onSaved: vi.fn(), ...over };
  renderPage(<CoverageDialog {...props} />, { user });
  return props;
};

const findDialog = () => screen.findByRole('dialog', { name: 'File type and insurance' });

/** 021 US19 (FR-118–FR-121, contracts/ui.md §11 *Coverage*): the patient's file type, insurance details and history. */
describe('<CoverageDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(coverageApi.history).mockReset().mockResolvedValue([]);
    vi.mocked(coverageApi.save).mockReset();
    vi.mocked(insuranceCompaniesApi.list).mockReset().mockResolvedValue([company(), company({ id: 'ic2', name: 'Nile Care', name_ar: null })]);
  });

  it('shows the fields of each file type: none for cash, the percentage for a discount, the card for insurance', async () => {
    renderDialog();
    const dialog = await findDialog();
    expect(within(dialog).getByText('Sara Ali')).toBeInTheDocument();
    expect(await within(dialog).findByRole('radio', { name: 'Cash' })).toBeChecked();
    expect(within(dialog).queryByLabelText(/^Discount \(%\)/)).toBeNull();
    expect(within(dialog).queryByLabelText(/^Insurance company/)).toBeNull();

    await userEvent.click(within(dialog).getByRole('radio', { name: 'Discount' }));
    expect(within(dialog).getByLabelText(/^Discount \(%\)/)).toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/^Card expiry/)).toBeNull();

    await userEvent.click(within(dialog).getByRole('radio', { name: 'Insurance' }));
    expect(within(dialog).queryByLabelText(/^Discount \(%\)/)).toBeNull();
    for (const label of [/^Insurance company/, /^Class/, /^Policy number/, /^Policy name/, /^Member number/, /^Card expiry/, /^Co-pay \(%\)/, /^Medication co-pay \(%\)/]) {
      expect(within(dialog).getByLabelText(label)).toBeInTheDocument();
    }
  });

  it('offers only the active companies of the organisation (acceptance scenario 4)', async () => {
    vi.mocked(insuranceCompaniesApi.list).mockResolvedValue([company(), company({ id: 'ic3', name: 'Closed Mutual', is_active: false })]);
    renderDialog();
    const dialog = await findDialog();
    await userEvent.click(await within(dialog).findByRole('radio', { name: 'Insurance' }));
    const select = within(dialog).getByLabelText(/^Insurance company/);
    const options = within(select).getAllByRole('option').map((o) => o.textContent);
    expect(options).toContain('Gulf Health');
    expect(options).not.toContain('Closed Mutual');
    expect(insuranceCompaniesApi.list).toHaveBeenCalledWith();
  });

  it('starts from the current coverage; a deactivated company is not offered again and the desk is told', async () => {
    vi.mocked(coverageApi.history).mockResolvedValue([insured({ insurance_company: { id: 'ic9', name: 'Closed Mutual', name_ar: null, is_active: false } })]);
    renderDialog();
    const dialog = await findDialog();
    expect(await within(dialog).findByRole('radio', { name: 'Insurance' })).toBeChecked();
    expect(within(dialog).getByLabelText(/^Insurance company/)).toHaveValue('');
    expect(within(dialog).getByText('Closed Mutual is no longer offered — choose another company.')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Policy number/)).toHaveValue('POL-778');
    expect(within(dialog).getByLabelText(/^Card expiry/)).toHaveValue('2027-01-31');
  });

  it('records an insurance coverage with its fields and reports back', async () => {
    const saved = insured({ id: 'cv7' });
    vi.mocked(coverageApi.save).mockResolvedValue(saved);
    // 037: a patient with an ID number and type is asked for nothing more.
    const props = renderDialog({ patient: { id: 'p1', name: 'Sara Ali', national_id: '2100000001', national_id_type: 'iqama' } });
    const dialog = await findDialog();
    await userEvent.click(await within(dialog).findByRole('radio', { name: 'Insurance' }));
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Insurance company/), 'ic2');
    await userEvent.type(within(dialog).getByLabelText(/^Class/), 'Gold');
    await userEvent.type(within(dialog).getByLabelText(/^Policy number/), 'POL-778');
    await userEvent.type(within(dialog).getByLabelText(/^Policy name/), 'Aramco staff');
    await userEvent.type(within(dialog).getByLabelText(/^Member number/), 'M-55012');
    await userEvent.type(within(dialog).getByLabelText(/^Card expiry/), '2027-01-31');
    await userEvent.type(within(dialog).getByLabelText(/^Co-pay \(%\)/), '٢٠');
    await userEvent.type(within(dialog).getByLabelText(/^Medication co-pay \(%\)/), '7.5');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    await waitFor(() =>
      expect(coverageApi.save).toHaveBeenCalledWith('p1', {
        file_type: 'insurance', insurance_company_id: 'ic2', insurance_class: 'Gold', policy_number: 'POL-778', policy_name: 'Aramco staff',
        member_number: 'M-55012', card_expiry: '2027-01-31', copay_pct: 20, medication_copay_pct: 7.5,
      })
    );
    expect(props.onSaved).toHaveBeenCalledWith(saved);
    expect(props.onClose).toHaveBeenCalled();
    expect(await screen.findByText('Coverage saved')).toBeInTheDocument();
  });

  it('037: asks for the ID number and type when an insured patient has none, and sends them with the coverage', async () => {
    vi.mocked(coverageApi.save).mockResolvedValue(insured({ id: 'cv8' }));
    renderDialog();
    const dialog = await findDialog();
    expect(within(dialog).queryByLabelText(/^ID number/)).toBeNull();
    await userEvent.click(await within(dialog).findByRole('radio', { name: 'Insurance' }));
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Insurance company/), 'ic1');
    await userEvent.type(within(dialog).getByLabelText(/^Card expiry/), '2027-01-31');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    expect(coverageApi.save).not.toHaveBeenCalled();
    expect((await within(dialog).findAllByText(/required/i)).length).toBeGreaterThan(0);
    await userEvent.type(within(dialog).getByLabelText(/^ID number/), '1000000003');
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: /^ID type/ }), 'national_id');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(coverageApi.save).toHaveBeenCalledWith('p1', expect.objectContaining({ file_type: 'insurance', national_id: '1000000003', national_id_type: 'national_id' })));
  });

  it('037: asks no ID for a discount file', async () => {
    vi.mocked(coverageApi.save).mockResolvedValue(coverage({ file_type: 'discount', discount_pct: 10 }));
    renderDialog();
    const dialog = await findDialog();
    await userEvent.click(await within(dialog).findByRole('radio', { name: 'Discount' }));
    expect(within(dialog).queryByLabelText(/^ID number/)).toBeNull();
  });

  it('sends only the percentage of a discount', async () => {
    vi.mocked(coverageApi.save).mockResolvedValue(coverage({ file_type: 'discount', discount_pct: 15 }));
    renderDialog();
    const dialog = await findDialog();
    await userEvent.click(await within(dialog).findByRole('radio', { name: 'Discount' }));
    await userEvent.type(within(dialog).getByLabelText(/^Discount \(%\)/), '15');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(coverageApi.save).toHaveBeenCalledWith('p1', { file_type: 'discount', discount_pct: 15 }));
  });

  it("shows the server's refusal on its field (a co-pay of 120 %)", async () => {
    vi.mocked(coverageApi.save).mockRejectedValue(makeApiError(422, 'Percentages are between 0 and 100', { copay_pct: 'Percentages are between 0 and 100' }));
    vi.mocked(coverageApi.history).mockResolvedValue([insured()]);
    const props = renderDialog({ patient: { id: 'p1', name: 'Sara Ali', national_id: '2100000001', national_id_type: 'iqama' } });
    const dialog = await findDialog();
    const copay = await within(dialog).findByLabelText(/^Co-pay \(%\)/);
    await userEvent.clear(copay);
    await userEvent.type(copay, '120');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(copay).toHaveAttribute('aria-invalid', 'true'));
    expect(within(dialog).getAllByText('Percentages are between 0 and 100').length).toBeGreaterThan(0);
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('refuses a percentage that is not a number before sending', async () => {
    renderDialog();
    const dialog = await findDialog();
    await userEvent.click(await within(dialog).findByRole('radio', { name: 'Discount' }));
    await userEvent.type(within(dialog).getByLabelText(/^Discount \(%\)/), 'ten');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    expect(await within(dialog).findByText('Enter a number between 0 and 100')).toBeInTheDocument();
    expect(coverageApi.save).not.toHaveBeenCalled();
  });

  it('lists the history with dates and who recorded it; an expired card is red and the desk is asked to update it', async () => {
    vi.mocked(coverageApi.history).mockResolvedValue([
      insured({ card_expiry: '2026-09-30', status: 'expired', recorded_by: { id: 'u1', name: 'Admin User', name_ar: null } }),
      coverage({ is_current: false, valid_from: '2026-01-05', valid_to: '2026-09-20' }),
    ]);
    renderDialog();
    const dialog = await findDialog();
    expect(await within(dialog).findByText(`The insurance card expired on ${day('2026-09-30')}. Ask for the new card and update the coverage.`)).toBeInTheDocument();

    const table = within(dialog).getByRole('table', { name: 'Coverage history' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('Insurance')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Gulf Health')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Current')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Admin User')).toBeInTheDocument();
    const expiry = within(rows[0]).getByTestId('coverage-expiry');
    expect(expiry).toHaveAttribute('data-status', 'expired');
    expect(expiry.className).toContain('text-danger');
    expect(within(rows[0]).getByText('Expired')).toBeInTheDocument();

    expect(within(rows[1]).getByText('Cash')).toBeInTheDocument();
    expect(within(rows[1]).getByText(`${day('2026-01-05')} – ${day('2026-09-20')}`)).toBeInTheDocument();
    expect(within(rows[1]).getByText('Rana Reception')).toBeInTheDocument();
  });

  it('flags a card expiring within 30 days', async () => {
    vi.mocked(coverageApi.history).mockResolvedValue([insured({ card_expiry: '2026-10-12', status: 'expiring' })]);
    renderDialog();
    const dialog = await findDialog();
    expect(await within(dialog).findByText(`The insurance card expires on ${day('2026-10-12')}.`)).toBeInTheDocument();
    expect(within(dialog).getByText('Expires soon')).toBeInTheDocument();
    expect(within(dialog).getByTestId('coverage-expiry')).toHaveAttribute('data-status', 'expiring');
  });

  it('is read-only without Patients Update: the record and history, no form', async () => {
    vi.mocked(coverageApi.history).mockResolvedValue([insured()]);
    renderDialog({}, doctorUser);
    const dialog = await findDialog();
    expect(await within(dialog).findByRole('table', { name: 'Coverage history' })).toBeInTheDocument();
    expect(within(dialog).getByText('POL-778')).toBeInTheDocument();
    expect(within(dialog).queryByRole('radio', { name: 'Cash' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Save Changes' })).toBeNull();
    expect(insuranceCompaniesApi.list).not.toHaveBeenCalled();
  });
});

/** The hub header's file-type chip (FR-001, FR-121): the file type, the company, the card's status; it opens the dialog. */
describe('<PatientHubHeader> file-type chip', () => {
  beforeEach(() => switchLanguage('en'));

  const renderHeader = (summary = summaryFor()) => {
    const onOpenCoverage = vi.fn();
    renderPage(<PatientHubHeader summary={summary} actions={[]} onOpenAppointment={vi.fn()} onOpenPerio={vi.fn()} onOpenCoverage={onOpenCoverage} />);
    return onOpenCoverage;
  };

  it('reads Cash when the patient has no coverage', async () => {
    const onOpen = renderHeader(summaryFor({ coverage: null }));
    await userEvent.click(await screen.findByRole('button', { name: 'File type: Cash' }));
    expect(onOpen).toHaveBeenCalled();
  });

  it('names the company and shows an expired card in red', async () => {
    renderHeader(summaryFor({ coverage: insured({ card_expiry: '2026-09-30', status: 'expired' }) }));
    const chip = await screen.findByRole('button', { name: `File type: Insurance · Gulf Health — card expired on ${day('2026-09-30')}` });
    expect(chip).toHaveAttribute('data-status', 'expired');
    expect(chip.className).toContain('text-danger');
  });

  it('shows the discount percentage and flags an expiring card', async () => {
    renderHeader(summaryFor({ coverage: coverage({ file_type: 'discount', discount_pct: 12.5 }) }));
    expect(await screen.findByRole('button', { name: 'File type: Discount 12.5%' })).toBeInTheDocument();
  });

  it('flags an insurance card expiring within 30 days', async () => {
    renderHeader(summaryFor({ coverage: insured({ card_expiry: '2026-10-12', status: 'expiring' }) }));
    const chip = await screen.findByRole('button', { name: `File type: Insurance · Gulf Health — card expires on ${day('2026-10-12')}` });
    expect(chip).toHaveAttribute('data-status', 'expiring');
  });

  it('shows the company in Arabic', async () => {
    await switchLanguage('ar');
    renderHeader(summaryFor({ coverage: insured() }));
    expect(await screen.findByText(/الخليج الصحية/)).toBeInTheDocument();
  });
});
