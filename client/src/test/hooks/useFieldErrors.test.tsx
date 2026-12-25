import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button, Input, Modal } from '../../components/ui';
import { ApiError } from '../../api/client';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { makeApiError } from '../mocks/api';

const Form = ({ error, inDialog = false }: { error: unknown; inDialog?: boolean }) => {
  const form = useFieldErrors();
  const fields = (
    <>
      <Input name="first_name" label="First" error={form.fieldErrors.first_name} />
      <Input name="phone" label="Phone" error={form.fieldErrors.phone} />
      <Input name="email" label="Email" error={form.fieldErrors.email} />
      <Button onClick={() => form.setFromError(error)}>Submit</Button>
    </>
  );
  return inDialog ? (
    <>
      <Input name="outside" label="Outside" error="bad" />
      <Modal open title="Dialog" onClose={() => undefined}>
        {fields}
      </Modal>
    </>
  ) : (
    <main>{fields}</main>
  );
};

/** 014 FR-002 (S001-1). */
describe('useFieldErrors focus', () => {
  it('focuses the first invalid field in page order after a refused save', async () => {
    render(<Form error={makeApiError(400, 'Invalid', { email: 'Email is invalid', phone: 'Phone is required' })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(screen.getByLabelText('Phone')).toHaveFocus();
  });

  it('prefers the open dialog over the page behind it', async () => {
    render(<Form inDialog error={makeApiError(400, 'Invalid', { email: 'Email is invalid' })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(screen.getByLabelText('Email')).toHaveFocus();
  });

  it('leaves focus alone when only a banner comes back', async () => {
    render(<Form error={makeApiError(409, 'Conflict')} />);
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(screen.getByRole('button', { name: 'Submit' })).toHaveFocus();
  });
});

const ListForm = ({ error }: { error: unknown }) => {
  const form = useFieldErrors();
  return (
    <main>
      <Input name="tooth" label="Tooth" error={form.fieldErrors.tooth} />
      {form.fieldErrorList.map((entry) => (
        <p key={`${entry.field}-${entry.tooth_number ?? 'x'}`}>{entry.message}</p>
      ))}
      <Button onClick={() => form.setFromError(error)}>Submit</Button>
      <Button onClick={() => form.clearField('tooth')}>Correct</Button>
    </main>
  );
};

/**
 * #744 follow-up: a span refusal carries one entry per covered tooth, so a field that keeps its list leaves the old refusals on screen
 * after the teeth have been corrected.
 */
describe('useFieldErrors — a corrected field drops every message it carried', () => {
  it('clears the per-tooth refusals as well as the first message', async () => {
    const error = new ApiError(
      422,
      'Refused',
      { tooth: 'Tooth 11: the kind is not allowed' },
      undefined,
      undefined,
      undefined,
      [
        { field: 'tooth', message: 'Tooth 11: the kind is not allowed', tooth_number: 11 },
        { field: 'tooth', message: 'A bar needs an implant under it', tooth_number: 12 },
      ]
    );
    render(<ListForm error={error} />);
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(screen.getAllByText('Tooth 11: the kind is not allowed')).toHaveLength(2);
    expect(screen.getByText('A bar needs an implant under it')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Correct' }));
    expect(screen.queryByText('Tooth 11: the kind is not allowed')).toBeNull();
    expect(screen.queryByText('A bar needs an implant under it')).toBeNull();
  });
});
