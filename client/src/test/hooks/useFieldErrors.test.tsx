import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button, Input, Modal } from '../../components/ui';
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
