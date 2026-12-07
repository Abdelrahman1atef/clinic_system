import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import PerioExam from '../../pages/PerioExam';
import * as perioApi from '../../api/perio';
import * as providersApi from '../../api/providers';
import { renderPage } from '../render';
import { adminUser, assistantUser, doctorUser } from '../mocks/api';
import { switchLanguage } from '../setup';
import { examDetail, examRow } from '../components/perio/fixtures';

vi.mock('../../api/perio', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/perio')>();
  return { ...actual, get: vi.fn(), getAssessment: vi.fn(), list: vi.fn(), update: vi.fn(), saveTooth: vi.fn(), complete: vi.fn(), reopen: vi.fn(), remove: vi.fn() };
});
// 021 US4: the page reads the patient for its strip.
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  const { stripPatient } = await import('./strip.fixtures');
  return { ...actual, get: vi.fn(async () => stripPatient()) };
});
vi.mock('../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/providers')>();
  return { ...actual, list: vi.fn() };
});

const provider = { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, email: 'd@c.com', specialty: null, branch_id: 'br1' };

const renderExam = (user = doctorUser) =>
  renderPage(<PerioExam />, {
    route: '/patients/p1/perio/e1',
    path: '/patients/:patientId/perio/:examId',
    user,
    extraRoutes: (
      <>
        <Route path="/patients/:id" element={<p>Patient profile</p>} />
        <Route path="/patients/:patientId/perio/compare" element={<p>Compare page</p>} />
      </>
    ),
  });

describe('<PerioExam>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(perioApi.get).mockReset().mockResolvedValue(examDetail());
    vi.mocked(perioApi.getAssessment).mockReset().mockResolvedValue({
      status: 'suggested', suggested: { diagnosis: null, stage: null, extent: null, grade: null, recall_interval_months: 6, reasons: [], missing: [] },
      diagnosis: null, stage: null, extent: null, grade: null, override_reasons: null, smoking: null, diabetes: null, hba1c: null, hba1c_date: null,
      teeth_lost_perio: null, bone_loss_pct: null, recall_interval_months: null, next_recall_date: null, confirmed_at: null, confirmed_by: null,
    });
    vi.mocked(perioApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(perioApi.update).mockReset();
    vi.mocked(perioApi.saveTooth).mockReset();
    vi.mocked(perioApi.complete).mockReset();
    vi.mocked(perioApi.reopen).mockReset();
    vi.mocked(perioApi.remove).mockReset();
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([provider]);
  });

  it('loads the exam: header, entry grid, graph and a live summary', async () => {
    renderExam();
    expect(await screen.findByRole('heading', { name: /Periodontal exam/ })).toBeInTheDocument();
    expect(screen.getByRole('grid', { name: 'Periodontal measurements' })).toBeInTheDocument();
    expect(screen.getByTestId('perio-graph')).toBeInTheDocument();
    expect(screen.getByTestId('perio-summary')).toBeInTheDocument();
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
    expect(perioApi.get).toHaveBeenCalledWith('e1');
  });

  it('redraws the graph and the live summary after a tooth is saved, without a reload', async () => {
    const user = userEvent.setup();
    vi.mocked(perioApi.saveTooth).mockImplementation(async (_id, toothNumber) => {
      const base = examDetail().teeth.find((t) => t.tooth_number === toothNumber)!;
      return {
        overwritten: false,
        tooth: {
          ...base,
          sites: {
            db: {
              probing_depth: 6, gingival_margin: 1, bleeding: true, suppuration: false, attachment_level: 7,
              plaque: null, plaque_index: null, gingival_index: null, mpi: null, mbi: null, recession: 1,
            },
          },
        },
      };
    });
    renderExam();
    await screen.findByRole('grid');
    expect(document.querySelectorAll('[data-testid="perio-graph"] [data-deep-site]')).toHaveLength(0);
    const cell = document.querySelector('[data-cell="2:pd:db"]') as HTMLElement;
    cell.focus();
    await user.keyboard('6');
    await user.keyboard('{ArrowRight}{Home}');
    await waitFor(() => expect(perioApi.saveTooth).toHaveBeenCalled());
    await waitFor(() => expect(document.querySelectorAll('[data-testid="perio-graph"] [data-deep-site]').length).toBeGreaterThan(0));
    expect(document.querySelectorAll('[data-testid="perio-graph"] [data-bop]').length).toBeGreaterThan(0);
  });

  it('shows a not-found state', async () => {
    vi.mocked(perioApi.get).mockRejectedValue(Object.assign(new Error('nf'), { status: 404 }));
    renderExam();
    expect(await screen.findByText('Periodontal exam not found.')).toBeInTheDocument();
  });

  it('edits the draft header', async () => {
    const user = userEvent.setup();
    vi.mocked(perioApi.update).mockResolvedValue(examDetail({ notes: 'Heavy calculus' }));
    renderExam();
    await screen.findByRole('grid');
    await user.type(screen.getByLabelText('Notes'), 'Heavy calculus');
    await user.click(screen.getByRole('button', { name: 'Save details' }));
    await waitFor(() =>
      expect(perioApi.update).toHaveBeenCalledWith('e1', {
        exam_date: '2026-09-30', examiner_id: 'u2', notes: 'Heavy calculus', exam_type: 'initial', exam_type_label: null,
      })
    );
  });

  it('completes a draft after a confirmation', async () => {
    const user = userEvent.setup();
    vi.mocked(perioApi.complete).mockResolvedValue(examDetail({ status: 'completed' }));
    renderExam();
    await screen.findByRole('grid');
    await user.click(screen.getByRole('button', { name: 'Complete exam' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/summary figures are fixed/)).toBeInTheDocument();
    expect(perioApi.complete).not.toHaveBeenCalled();
    vi.mocked(perioApi.get).mockResolvedValue(examDetail({ status: 'completed', summary: examRow().summary, completed_at: '2026-09-30T10:00:00.000Z', was_completed: true }));
    await user.click(within(dialog).getByRole('button', { name: 'Complete exam' }));
    await waitFor(() => expect(perioApi.complete).toHaveBeenCalledWith('e1'));
    await waitFor(() => expect(screen.getByText('Completed')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Complete exam' })).not.toBeInTheDocument();
  });

  it('is read-only when completed; only Owner/Admin get Reopen', async () => {
    vi.mocked(perioApi.get).mockResolvedValue(examDetail({ status: 'completed', was_completed: true, summary: examRow().summary }));
    renderExam(doctorUser);
    expect(await screen.findByText('This exam is completed and read-only.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reopen exam' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Complete exam' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete draft' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Notes')).not.toBeInTheDocument();
    expect(screen.queryByText('Live')).not.toBeInTheDocument();
  });

  it('reopens a completed exam for an admin after a confirmation', async () => {
    const user = userEvent.setup();
    vi.mocked(perioApi.get).mockResolvedValue(examDetail({ status: 'completed', was_completed: true, summary: examRow().summary }));
    vi.mocked(perioApi.reopen).mockResolvedValue(examDetail({ was_completed: true, summary: null }));
    renderExam(adminUser);
    await screen.findByText('This exam is completed and read-only.');
    await user.click(screen.getByRole('button', { name: 'Reopen exam' }));
    const dialog = await screen.findByRole('dialog');
    vi.mocked(perioApi.get).mockResolvedValue(examDetail({ was_completed: true }));
    await user.click(within(dialog).getByRole('button', { name: 'Reopen exam' }));
    await waitFor(() => expect(perioApi.reopen).toHaveBeenCalledWith('e1'));
    await waitFor(() => expect(screen.getByText('Draft')).toBeInTheDocument());
  });

  it('offers Delete draft only for a draft that was never completed, and returns to the patient', async () => {
    const user = userEvent.setup();
    vi.mocked(perioApi.remove).mockResolvedValue({ id: 'e1', deleted_at: 'now' });
    renderExam();
    await screen.findByRole('grid');
    await user.click(screen.getByRole('button', { name: 'Delete draft' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete draft' }));
    await waitFor(() => expect(perioApi.remove).toHaveBeenCalledWith('e1'));
    expect(await screen.findByText('Patient profile')).toBeInTheDocument();
  });

  it('hides Delete draft on a reopened exam', async () => {
    vi.mocked(perioApi.get).mockResolvedValue(examDetail({ was_completed: true }));
    renderExam(adminUser);
    await screen.findByRole('grid');
    expect(screen.queryByRole('button', { name: 'Delete draft' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Complete exam' })).toBeInTheDocument();
  });

  it('offers Compare when an earlier completed exam exists and shows its depths as references', async () => {
    const user = userEvent.setup();
    vi.mocked(perioApi.list).mockResolvedValue([examRow({ id: 'e0', exam_date: '2026-06-01' })]);
    vi.mocked(perioApi.get).mockImplementation(async (id: string) =>
      id === 'e0'
        ? examDetail({ id: 'e0', status: 'completed', exam_date: '2026-06-01' }, {
            1: {
              sites: {
                db: {
                  probing_depth: 6, gingival_margin: null, bleeding: false, suppuration: false, attachment_level: null,
                  plaque: null, plaque_index: null, gingival_index: null, mpi: null, mbi: null, recession: null,
                },
              },
            },
          })
        : examDetail()
    );
    renderExam();
    await screen.findByRole('grid');
    await waitFor(() => expect(document.querySelector('[data-cell="1:pd:db"] [data-previous="6"]')).not.toBeNull());
    await user.click(screen.getByRole('button', { name: 'Compare' }));
    expect(await screen.findByText('Compare page')).toBeInTheDocument();
  });

  it('is read-only for a user without perio_chart:write', async () => {
    const reader = { ...assistantUser, permissions: ['patients:read', 'perio_chart:read'] };
    renderExam(reader);
    await screen.findByRole('grid');
    expect(screen.queryByRole('button', { name: 'Complete exam' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Notes')).not.toBeInTheDocument();
    expect(providersApi.list).not.toHaveBeenCalled();
  });
});
