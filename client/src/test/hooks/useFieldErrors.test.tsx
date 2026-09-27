import { describe, it, expect } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { Input, Modal } from '../../components/ui';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { makeApiError } from '../mocks/api';

let trigger: (err: unknown) => void = () => undefined;

const Form = ({ inDialog = false }: { inDialog?: boolean }) => {
  const form = useFieldErrors();
  trigger = form.setFromError;
  const fields = (
    <>
      <Input name="first_name" label="First" error={form.fieldErrors.first_name} />
      <Input name="phone" label="Phone" error={form.fieldErrors.phone} />
      <Input name="email" label="Email" error={form.fieldErrors.email} />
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
  it('focuses the first invalid field in page order after a refused save', () => {
    render(<Form />);
    act(() => trigger(makeApiError(400, 'Invalid', { email: 'Email is invalid', phone: 'Phone is required' })));
    expect(screen.getByLabelText('Phone')).toHaveFocus();
  });

  it('prefers the open dialog over the page behind it', () => {
    render(<Form inDialog />);
    act(() => trigger(makeApiError(400, 'Invalid', { email: 'Email is invalid' })));
    expect(screen.getByLabelText('Email')).toHaveFocus();
  });

  it('leaves focus alone when only a banner comes back', () => {
    render(<Form />);
    const first = screen.getByLabelText('First');
    first.focus();
    act(() => trigger(makeApiError(409, 'Conflict')));
    expect(first).toHaveFocus();
  });
});
