import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { Route } from 'react-router-dom';
import AddPatient from '../../../pages/AddPatient';
import { usePatientCatalogOptions } from '../../../components/patients/usePatientCatalogOptions';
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

/** Lets the form sit open the way it does while a receptionist types a name and a phone number. */
const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A local installation answers one clinic on one machine, and the API keeps a ceiling of 1200 requests a minute per client address
 * (`RATE_LIMIT_API`, `server/src/app.ts`) so that a runaway loop is refused instead of served. A person registering a patient must never be
 * the one who reaches it: the form's own reading of the catalogue has to be a handful of requests per opening, not a request per render.
 *
 * Measured before this case existed: the form read the allergy catalogue about once every 2 ms for as long as it stayed open, which spent the
 * whole minute's allowance in seconds and refused the *registration* with `errors.too_many_requests`.
 */
describe('the patient form does not spend the API ceiling on its own', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(patientsApi.duplicates).mockReset().mockResolvedValue([]);
  });

  it('reads each catalogue once, however long the form stays open', async () => {
    const calls: string[] = [];
    vi.mocked(catalogApi.patientOptions).mockReset().mockImplementation(async (kind) => {
      calls.push(kind);
      // A round trip: the answer arrives on a later task, so nothing here can recurse inside one render.
      await settle(0);
      return kind === 'allergy' ? { ...empty, items: [row as never], total: 1 } : empty;
    });

    renderAdd();
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    await settle(250);

    expect(calls.filter((kind) => kind === 'allergy')).toHaveLength(1);
    expect(calls.filter((kind) => kind === 'chronic_condition')).toHaveLength(1);
    expect(calls.length).toBeLessThanOrEqual(2);
  });

  /**
   * The same loop had a second way in: a caller that passes its own array literal (`VisitAllergiesCard` passes `[]`) hands over a new array on
   * every render, so the fallback list alone was not the whole guard. This probe is that caller, with nothing else on the page.
   */
  it('reads the catalogue once for a caller that passes a fresh fallback list', async () => {
    const calls: string[] = [];
    vi.mocked(catalogApi.patientOptions).mockReset().mockImplementation(async (kind) => {
      calls.push(kind);
      await settle(0);
      return { ...empty, items: [row as never], total: 1 };
    });
    const Probe = () => {
      const options = usePatientCatalogOptions('allergy', []);
      return <p>{options.join(',')}</p>;
    };

    renderPage(<Probe />, { route: '/probe', path: '/probe' });
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    await settle(250);

    expect(calls).toHaveLength(1);
    expect(screen.getByText('Latex / اللاتكس')).toBeInTheDocument();
  });
});
