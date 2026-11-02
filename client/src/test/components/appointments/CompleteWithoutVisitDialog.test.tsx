import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CompleteWithoutVisitDialog } from '../../../components/appointments/CompleteWithoutVisitDialog';
import type * as appointmentsApi from '../../../api/appointments';
import { makeApiError } from '../../mocks/api';

/** Audit CLN-13 (D9): an Owner or Admin closes an appointment that has no visit only with a reason of 3-300 characters. */
describe('<CompleteWithoutVisitDialog> (D9)', () => {
  const done = { id: 'a1', status: 'completed' } as appointmentsApi.Appointment;
  const renderDialog = (complete = vi.fn().mockResolvedValue(done)) => {
    const props = { complete, patientName: 'Sara Ali', onClose: vi.fn(), onCompleted: vi.fn() };
    render(<CompleteWithoutVisitDialog {...props} />);
    return props;
  };
  const confirm = () => screen.getByRole('button', { name: 'Complete' });

  it('keeps the confirm button disabled until the reason has 3 characters, then sends it trimmed', async () => {
    const user = userEvent.setup();
    const props = renderDialog();
    expect(confirm()).toBeDisabled();
    await user.type(screen.getByRole('textbox'), '  ab ');
    expect(confirm()).toBeDisabled();
    await user.type(screen.getByRole('textbox'), 'c');
    expect(confirm()).toBeEnabled();
    await user.click(confirm());
    await waitFor(() => expect(props.complete).toHaveBeenCalledWith('ab c'));
    expect(props.onCompleted).toHaveBeenCalledWith(done);
  });

  it('shows the server refusal and does not report completion', async () => {
    const user = userEvent.setup();
    const props = renderDialog(vi.fn().mockRejectedValue(makeApiError(409, 'Nope, this appointment changed.')));
    await user.type(screen.getByRole('textbox'), 'Seen elsewhere');
    await user.click(confirm());
    expect(await screen.findByText('Nope, this appointment changed.')).toBeInTheDocument();
    expect(props.onCompleted).not.toHaveBeenCalled();
  });
});
