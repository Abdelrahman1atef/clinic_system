import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProcedureDialog from '../../../components/encounters/ProcedureDialog';
import * as dentalApi from '../../../api/dental';
import * as encountersApi from '../../../api/encounters';
import * as servicesApi from '../../../api/services';
import * as providersApi from '../../../api/providers';
import * as treatmentPlansApi from '../../../api/treatment-plans';
import { renderPage } from '../../render';
import { adultTeeth } from '../dental/fixtures';
import { adminUser } from '../../mocks/api';

vi.mock('../../../api/dental');
vi.mock('../../../api/encounters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/encounters')>()),
  addProcedure: vi.fn(),
  updateProcedure: vi.fn(),
}));
vi.mock('../../../api/services', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/services')>()), list: vi.fn() }));
vi.mock('../../../api/providers', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/providers')>()), list: vi.fn() }));
vi.mock('../../../api/treatment-plans', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/treatment-plans')>()), listForPatient: vi.fn() }));

const user = {
  ...adminUser,
  permissions: [...adminUser.permissions, 'dental_chart:read', 'dental_chart:write'],
  scopes: { ...adminUser.scopes, 'dental_chart:read': 'all', 'dental_chart:write': 'all' },
  preferences: { tooth_label_mode: 'universal' } as Record<string, unknown>,
};

beforeEach(() => {
  vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
  vi.mocked(providersApi.list).mockReset().mockResolvedValue([] as never);
  vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
  vi.mocked(encountersApi.addProcedure).mockReset();
  // The chart's teeth drive the kinds and surfaces offered, so the dialog asks for them as soon as a tooth is typed.
  vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue({ id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' });
  vi.mocked(dentalApi.listTeeth).mockReset().mockResolvedValue(adultTeeth({ 14: { status: 'present' }, 15: { status: 'present' } }));
});

/**
 * The person is looking at the field, so the field is where the refusal goes: named as the label names it, never in a summary at the
 * bottom that says "check the highlighted fields" over fields that say nothing.
 */
describe('procedure dialog — the field says what is wrong', () => {
  it('names each empty required field under the field, sends nothing, and shows no summary banner', async () => {
    const u = userEvent.setup();
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={null} onClose={() => {}} onSaved={() => {}} />, { user });

    await u.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(await screen.findByText('Name is required.')).toBeInTheDocument();
    expect(screen.getByText('Unit price is required.')).toBeInTheDocument();
    // The message is the field's: the control carries the label, the asterisk and the state a screen reader announces.
    expect(screen.getByLabelText(/^Name/)).toHaveAttribute('aria-invalid', 'true');
    // Nothing was sent, and no generic sentence appeared anywhere.
    expect(encountersApi.addProcedure).not.toHaveBeenCalled();
    expect(screen.queryByText('Please correct the highlighted fields.')).not.toBeInTheDocument();

    // Correcting one field clears its message and leaves the other one standing.
    await u.type(screen.getByLabelText(/^Name/), 'Filling');
    expect(screen.queryByText('Name is required.')).not.toBeInTheDocument();
    expect(screen.getByText('Unit price is required.')).toBeInTheDocument();
  });

  /**
   * #751 review: the tooth refusal was cleared only by the next Save, so the message sat under a field the person had already corrected.
   * Correcting the tooth clears it there and then - the same shape as the name case above.
   */
  it('drops the tooth refusal as soon as the tooth is corrected, without saving again', async () => {
    const u = userEvent.setup();
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={null} onClose={() => {}} onSaved={() => {}} />, { user });

    await u.type(await screen.findByLabelText(/^Name/), 'Filling');
    await u.type(screen.getByLabelText(/^Unit price/), '100');
    const teeth = screen.getByLabelText(/^Tooth numbers/);
    await u.type(teeth, '99');
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));

    // 99 is not a tooth in the chart's notation: the refusal is under the tooth field, and nothing was sent.
    expect(await screen.findByText(/Not a tooth in/)).toBeInTheDocument();
    expect(encountersApi.addProcedure).not.toHaveBeenCalled();

    await u.clear(teeth);
    await u.type(teeth, '14');
    expect(screen.queryByText(/Not a tooth in/)).not.toBeInTheDocument();
  });
});
