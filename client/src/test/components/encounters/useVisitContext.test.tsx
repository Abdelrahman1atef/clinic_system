import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import * as coverageApi from '../../../api/coverage';
import * as patientsApi from '../../../api/patients';
import { useVisitContext } from '../../../components/encounters/useVisitContext';
import { makeApiError } from '../../mocks/api';

vi.mock('../../../api/patients', () => ({ get: vi.fn() }));
vi.mock('../../../api/coverage', () => ({ get: vi.fn() }));

const insured = { id: 'c1', patient_id: 'p1', file_type: 'insurance' } as coverageApi.Coverage;

const render = (patient = 'p1', visit = 'e1', enabled = true) =>
  renderHook((props: { patient: string; visit: string; enabled: boolean }) => useVisitContext(props.patient, props.visit, props.enabled), {
    initialProps: { patient, visit, enabled },
  });

/**
 * 064 (MVP v1.63.10 §9 rule 16, data-model.md): the visit cards' optional reads - distinct loading / failed / ready states, a null
 * coverage is a successful *Cash*, nothing is requested without Patients Read, and an answer for another patient or visit is dropped.
 */
describe('useVisitContext', () => {
  beforeEach(() => {
    vi.mocked(patientsApi.get).mockReset().mockResolvedValue({ id: 'p1', photo_url: '/patients/p1/photo?v=1' } as never);
    vi.mocked(coverageApi.get).mockReset().mockResolvedValue(null);
  });

  it('is idle and requests nothing without Patients Read', () => {
    const { result } = render('p1', 'e1', false);
    expect(result.current.photo).toEqual({ status: 'idle' });
    expect(result.current.coverage).toEqual({ status: 'idle' });
    expect(patientsApi.get).not.toHaveBeenCalled();
    expect(coverageApi.get).not.toHaveBeenCalled();
  });

  it('loads, then is ready: a null coverage is ready with no value, never an error', async () => {
    const { result } = render();
    expect(result.current.coverage).toEqual({ status: 'loading' });
    expect(result.current.photo).toEqual({ status: 'loading' });
    await waitFor(() => expect(result.current.coverage.status).toBe('ready'));
    expect(result.current.coverage).toEqual({ status: 'ready', value: null });
    await waitFor(() => expect(result.current.photo).toEqual({ status: 'ready', value: '/patients/p1/photo?v=1' }));
  });

  it('keeps a failed read apart from a null answer, each read on its own', async () => {
    vi.mocked(coverageApi.get).mockRejectedValue(makeApiError(500, 'Server error'));
    const { result } = render();
    await waitFor(() => expect(result.current.coverage).toEqual({ status: 'error' }));
    await waitFor(() => expect(result.current.photo.status).toBe('ready'));
  });

  it('reads the coverage again on retry, and shows loading meanwhile', async () => {
    vi.mocked(coverageApi.get).mockRejectedValueOnce(makeApiError(500, 'Server error')).mockResolvedValue(insured);
    const { result } = render();
    await waitFor(() => expect(result.current.coverage.status).toBe('error'));
    act(() => result.current.retryCoverage());
    expect(result.current.coverage).toEqual({ status: 'loading' });
    await waitFor(() => expect(result.current.coverage).toEqual({ status: 'ready', value: insured }));
    expect(coverageApi.get).toHaveBeenCalledTimes(2);
  });

  it('drops a late answer for the previous patient and never shows it for the next', async () => {
    let answerFirst: (value: coverageApi.Coverage | null) => void = () => undefined;
    vi.mocked(coverageApi.get).mockImplementation((id: string) =>
      id === 'p1' ? new Promise<coverageApi.Coverage | null>((resolve) => { answerFirst = resolve; }) : Promise.resolve(null)
    );
    const { result, rerender } = render('p1', 'e1');
    expect(result.current.coverage).toEqual({ status: 'loading' });

    rerender({ patient: 'p2', visit: 'e2', enabled: true });
    await waitFor(() => expect(result.current.coverage).toEqual({ status: 'ready', value: null }));
    await act(async () => answerFirst(insured));
    expect(result.current.coverage).toEqual({ status: 'ready', value: null });
  });

  it('reads again for another visit of the same patient', async () => {
    const { result, rerender } = render('p1', 'e1');
    await waitFor(() => expect(result.current.coverage.status).toBe('ready'));
    rerender({ patient: 'p1', visit: 'e2', enabled: true });
    expect(result.current.coverage).toEqual({ status: 'loading' });
    await waitFor(() => expect(result.current.coverage.status).toBe('ready'));
    expect(coverageApi.get).toHaveBeenCalledTimes(2);
  });
});
