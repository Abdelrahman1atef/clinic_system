import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EmergencyTakeoverAction } from '../../../components/care-episodes/EmergencyTakeoverAction';
import * as careEpisodesApi from '../../../api/care-episodes';
import { renderPage } from '../../render';
import { doctorUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/care-episodes', () => ({ takeoverContext: vi.fn(), emergencyTakeover: vi.fn() }));

const eligibleDoctor = {
  ...doctorUser,
  permissions: [...doctorUser.permissions, 'care_episodes:read_context', 'care_episodes:takeover', 'encounters:update'],
};
const context: careEpisodesApi.TakeoverContext = {
  episode_id: 'ep1', encounter_id: 'enc1', branch_id: 'br1', revision: 4,
  responsible_provider_id: 'old-doctor', appointment_status: 'checked_in', encounter_status: 'in_progress', can_take_over: true,
};

describe('<EmergencyTakeoverAction>', () => {
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(careEpisodesApi.takeoverContext).mockReset().mockResolvedValue(context);
    vi.mocked(careEpisodesApi.emergencyTakeover).mockReset().mockResolvedValue({
      episode_id: 'ep1', encounter_id: 'enc1', responsible_provider_id: 'doctor-1', revision: 5,
    });
  });

  it('does not discover takeover context without the explicit takeover grants', () => {
    renderPage(<EmergencyTakeoverAction encounterId="enc1" status="in_progress" onTakenOver={() => undefined} />, { user: doctorUser });
    expect(careEpisodesApi.takeoverContext).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Emergency takeover' })).not.toBeInTheDocument();
  });

  it('requires a reason and explicit confirmation, then submits the locked revision once', async () => {
    const user = userEvent.setup();
    const onTakenOver = vi.fn();
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('11111111-1111-4111-8111-111111111111');
    renderPage(<EmergencyTakeoverAction encounterId="enc1" status="in_progress" onTakenOver={onTakenOver} />, { user: eligibleDoctor as typeof doctorUser });
    await user.click(await screen.findByRole('button', { name: 'Emergency takeover' }));
    const dialog = screen.getByRole('dialog', { name: 'Take over this in-progress visit?' });
    const submit = screen.getByRole('button', { name: 'Take over visit' });
    await user.click(submit);
    expect(careEpisodesApi.emergencyTakeover).not.toHaveBeenCalled();
    await user.type(screen.getByRole('textbox', { name: 'Reason for takeover' }), 'Urgent provider absence');
    await user.click(screen.getByRole('checkbox', { name: 'I confirm this is an emergency and I will continue this visit.' }));
    await user.click(submit);
    await waitFor(() => expect(careEpisodesApi.emergencyTakeover).toHaveBeenCalledWith('enc1', {
      expected_revision: 4, idempotency_key: '11111111-1111-4111-8111-111111111111', reason: 'Urgent provider absence', confirm: true,
    }));
    expect(onTakenOver).toHaveBeenCalledTimes(1);
    expect(dialog).not.toBeVisible();
  });
});
