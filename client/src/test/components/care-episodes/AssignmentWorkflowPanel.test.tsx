import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as careEpisodesApi from '../../../api/care-episodes';
import { AssignmentWorkflowPanel } from '../../../components/care-episodes/AssignmentWorkflowPanel';
import { renderPage } from '../../render';
import { doctorUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/care-episodes', () => ({
  assignmentContext: vi.fn(), assignmentTargets: vi.fn(), createAssignmentOffer: vi.fn(),
}));

const doctor = { ...doctorUser, permissions: [...doctorUser.permissions, 'care_episodes:read_context', 'care_episodes:transfer', 'encounters:update'] };
const target = { id: 'doctor-2', first_name: 'Mona', last_name: 'Doctor', first_name_ar: 'منى', last_name_ar: 'طبيبة' };
const context: careEpisodesApi.AssignmentContext = {
  episode_id: 'ep-1', parent_type: 'encounter', parent_id: 'enc-1', branch_id: 'br-1', revision: 5,
  status: 'active', encounter_status: 'in_progress', appointment_status: 'checked_in',
  responsible_provider: { id: doctor.id, first_name: doctor.first_name, last_name: doctor.last_name, first_name_ar: null, last_name_ar: null },
  responsible_receptionist: null, pending_offers: [], assignment_history: [{
    id: 'history-1', mode: 'initial_assignment', responsibility_revision: 1, reason_category: null, reason: null,
    evidence_reference: null, created_at: '2026-12-07T12:00:00Z',
    actor: { id: doctor.id, first_name: doctor.first_name, last_name: doctor.last_name, first_name_ar: null, last_name_ar: null },
    provider_before: null,
    provider_after: { id: doctor.id, first_name: doctor.first_name, last_name: doctor.last_name, first_name_ar: null, last_name_ar: null },
    receptionist_before: null, receptionist_after: null,
  }],
  capabilities: { offer_provider: true, handover_desk: false, resolve_assignment: false },
};

describe('<AssignmentWorkflowPanel>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(careEpisodesApi.assignmentContext).mockReset().mockResolvedValue(context);
    vi.mocked(careEpisodesApi.assignmentTargets).mockReset().mockResolvedValue([target]);
    vi.mocked(careEpisodesApi.createAssignmentOffer).mockReset().mockResolvedValue({ id: 'offer-1', status: 'pending' });
  });

  it('loads candidates and submits a revision-bound provider transfer offer', async () => {
    const user = userEvent.setup();
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('22222222-2222-4222-8222-222222222222');
    renderPage(<AssignmentWorkflowPanel parentType="encounter" parentId="enc-1" status="in_progress" />, { user: doctor as typeof doctorUser });
    expect(await screen.findByText('Responsible doctor:')).toBeInTheDocument();
    const history = screen.getByText('Assignment history').closest('details');
    expect(history).not.toBeNull();
    if (history) history.open = true;
    expect(screen.getByText('Initial assignment', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Revision 1', { exact: false })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Doctor transfer' }));
    expect(await screen.findByRole('option', { name: 'Mona Doctor' })).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Reason for the offer' }), 'Covering the next part of care');
    await user.click(screen.getByRole('button', { name: 'Send offer' }));
    await waitFor(() => expect(careEpisodesApi.createAssignmentOffer).toHaveBeenCalledWith('encounter', 'enc-1', 'provider-transfers', {
      expected_revision: 5, target_user_id: target.id, idempotency_key: '22222222-2222-4222-8222-222222222222',
      reason_category: 'coverage', reason: 'Covering the next part of care',
    }));
  });

  it('does not request assignment context without the explicit read capability', () => {
    renderPage(<AssignmentWorkflowPanel parentType="encounter" parentId="enc-1" status="in_progress" />, { user: doctorUser });
    expect(careEpisodesApi.assignmentContext).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'Visit responsibility' })).not.toBeInTheDocument();
  });
});
