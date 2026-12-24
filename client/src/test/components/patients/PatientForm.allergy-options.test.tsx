import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import AddPatient from '../../../pages/AddPatient';
import * as catalogApi from '../../../api/clinical-catalog';
import * as patientsApi from '../../../api/patients';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/patients');
vi.mock('../../../api/clinical-catalog');
vi.mock('../../../api/consent');
vi.mock('../../../api/coverage');
vi.mock('../../../api/insurance-companies');
vi.mock('../../../api/images', () => ({ fetchImage: vi.fn() }));

const row = {
  id: 'a1', kind: 'allergy', code_system: 'local', code: null, name: 'Latex', name_ar: 'اللاتكس', synonyms: [],
  dental_condition: null, tooth_status: null, is_system: true, is_active: true,
};
const empty = { items: [], total: 0, page: 1, limit: 100 };

const renderAdd = () =>
  renderPage(<AddPatient />, { route: '/patients/new', path: '/patients/new', extraRoutes: <Route path="/patients/:id" element={<p>profile page</p>} /> });

/**
 * #534: the allergy suggestions are the clinical catalogue's `allergy` rows, not a list of the client's own - and the field is a set of
 * suggestions, so a clinic whose catalogue has not been seeded yet loses the suggestions and nothing else.
 */
describe('#534 — the patient form reads the allergy catalogue', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(patientsApi.duplicates).mockReset().mockResolvedValue([]);
  });

  it('offers the rows the server seeded', async () => {
    vi.mocked(catalogApi.patientOptions).mockReset().mockImplementation(async (kind) =>
      kind === 'allergy' ? { ...empty, items: [row as never], total: 1 } : empty
    );
    const user = userEvent.setup();
    renderAdd();
    await user.click(screen.getByLabelText('Allergies'));
    expect(await screen.findByText('Latex / اللاتكس')).toBeInTheDocument();
  });

  it('still takes an allergy typed by hand when the catalogue has nothing in it', async () => {
    vi.mocked(catalogApi.patientOptions).mockReset().mockResolvedValue(empty);
    const user = userEvent.setup();
    renderAdd();
    // typing and leaving the field keeps what was typed (ChipListInput's `keepTyped`), with no suggestions to pick from
    await user.type(screen.getByLabelText('Allergies'), 'Strawberries');
    await user.tab();
    expect(await screen.findByText('Strawberries')).toBeInTheDocument();
  });
});
