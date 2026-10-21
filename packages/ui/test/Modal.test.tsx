import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Modal } from '../src/Modal';
import { switchLanguage } from './setup';

describe('<Modal>', () => {
  it('renders nothing when closed', () => {
    render(<Modal open={false} onClose={() => {}} title="T">body</Modal>);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens with the title as its accessible name and a footer', () => {
    render(
      <Modal open onClose={() => {}} title="Add user" footer={<button type="button">ok</button>}>
        body
      </Modal>
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('open');
    expect(dialog).toHaveAccessibleName('Add user');
    expect(screen.getByText('body')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ok' })).toBeInTheDocument();
  });

  it('closes on Escape (cancel event) and on backdrop click, but not on inner clicks', () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose} title="T">
        <p>inner</p>
      </Modal>
    );
    const dialog = screen.getByRole('dialog');
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(screen.getByText('inner'));
    fireEvent.click(screen.getByText('inner'));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(dialog);
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  // Audit 2026-10-19 (AUD-09): selecting text in a field and releasing the mouse past the content sends the click to the
  // <dialog> (the common ancestor) — that must not close the form and lose what was typed.
  it('does not close when a press started inside the content and was released on the backdrop', () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose} title="T">
        <input aria-label="Name" defaultValue="typed text" />
      </Modal>
    );
    const dialog = screen.getByRole('dialog');
    const field = screen.getByLabelText('Name');
    fireEvent.pointerDown(field);
    fireEvent.mouseDown(field);
    fireEvent.click(dialog);
    expect(onClose).not.toHaveBeenCalled();
    // The press is forgotten after its click: a later click with no press of its own does not close either.
    fireEvent.click(dialog);
    expect(onClose).not.toHaveBeenCalled();
    // A press and a release both on the backdrop close it, once.
    fireEvent.pointerDown(dialog);
    fireEvent.mouseDown(dialog);
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a backdrop press inside a dialog opened in another closes only the inner one', () => {
    const onOuterClose = vi.fn();
    const onInnerClose = vi.fn();
    render(
      <Modal open onClose={onOuterClose} title="Outer">
        <Modal open onClose={onInnerClose} title="Inner">
          <p>inner body</p>
        </Modal>
      </Modal>
    );
    const inner = screen.getByRole('dialog', { name: 'Inner' });
    fireEvent.mouseDown(inner);
    fireEvent.click(inner);
    expect(onInnerClose).toHaveBeenCalledTimes(1);
    expect(onOuterClose).not.toHaveBeenCalled();
  });

  it('Escape in a dialog opened inside another closes only the inner one', () => {
    // 020 walk: the intake dialog opens from inside the appointment dialog. React passes the inner dialog's
    // cancel event on to the outer Modal's handler, which closed both.
    const onOuterClose = vi.fn();
    const onInnerClose = vi.fn();
    render(
      <Modal open onClose={onOuterClose} title="Outer">
        <Modal open onClose={onInnerClose} title="Inner">
          <p>inner body</p>
        </Modal>
      </Modal>
    );
    const inner = screen.getByRole('dialog', { name: 'Inner' });
    const escape = new Event('cancel', { cancelable: true });
    fireEvent(inner, escape);
    expect(onInnerClose).toHaveBeenCalledTimes(1);
    expect(onOuterClose).not.toHaveBeenCalled();
    expect(escape.defaultPrevented).toBe(true);

    fireEvent(screen.getByRole('dialog', { name: 'Outer' }), new Event('cancel', { cancelable: true }));
    expect(onOuterClose).toHaveBeenCalledTimes(1);
    expect(onInnerClose).toHaveBeenCalledTimes(1);
  });

  it('has a localised close button', async () => {
    await switchLanguage('ar');
    const onClose = vi.fn();
    render(<Modal open onClose={onClose} title="T">x</Modal>);
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));
    expect(onClose).toHaveBeenCalled();
  });
});
