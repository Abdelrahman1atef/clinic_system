import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Modal } from '../src/Modal';
import { Select } from '../src/Select';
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

  it('closes on Escape (cancel event) and on the close button while nothing was changed', () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose} title="T">
        <p>inner</p>
      </Modal>
    );
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  // Owner 2026-10-23 (supersedes AUD-09): a click outside never closes a dialog — nothing typed is lost by a stray click.
  it('never closes on a click outside (the backdrop), nor on inner clicks', () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose} title="T">
        <input aria-label="Name" defaultValue="typed text" />
      </Modal>
    );
    const dialog = screen.getByRole('dialog');
    fireEvent.pointerDown(dialog);
    fireEvent.mouseDown(dialog);
    fireEvent.click(dialog);
    fireEvent.mouseDown(screen.getByLabelText('Name'));
    fireEvent.click(screen.getByLabelText('Name'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('owner 2026-10-23: after a change, Escape and the close button warn first — Keep editing stays, Discard closes', () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose} title="T">
        <input aria-label="Name" />
      </Modal>
    );
    fireEvent.input(screen.getByLabelText('Name'), { target: { value: 'typed' } });
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(onClose).not.toHaveBeenCalled();
    const warning = screen.getByRole('alertdialog', { name: 'Your changes will be lost if you close this.' });
    expect(screen.getByRole('button', { name: 'Keep editing' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(warning).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a submitted form counts as saved; a search box never counts as a change', () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose} title="T">
        <form onSubmit={(e) => e.preventDefault()}>
          <input aria-label="Find" type="search" />
          <input aria-label="Name" />
          <button type="submit">Save</button>
        </form>
      </Modal>
    );
    fireEvent.input(screen.getByLabelText('Find'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.input(screen.getByLabelText('Name'), { target: { value: 'typed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  // Final-walk gate 2026-10-24: an `onInput` listener on the dialog made the booking dialog's Source select snap back to its old
  // value (client Appointments test *last booking source* guards that full case). Here: a select change keeps its value and
  // counts as a change through the dialog's `onChange`.
  it('keeps a controlled select\'s new option (and still counts it as a change)', async () => {
    const Form = () => {
      const [source, setSource] = useState('phone');
      return (
        <Modal open onClose={() => {}} title="T">
          <Select name="source" label="Source" value={source} onChange={(e) => setSource(e.target.value)} options={[{ value: 'phone', label: 'Phone' }, { value: 'referral', label: 'Referral' }]} />
          <output>{source}</output>
        </Modal>
      );
    };
    render(<Form />);
    await userEvent.selectOptions(screen.getByLabelText('Source'), 'referral');
    expect(screen.getByLabelText('Source')).toHaveValue('referral');
    expect(screen.getByText('referral')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it('a change inside a dialog opened in another belongs to the inner one', () => {
    const onOuterClose = vi.fn();
    const onInnerClose = vi.fn();
    render(
      <Modal open onClose={onOuterClose} title="Outer">
        <Modal open onClose={onInnerClose} title="Inner">
          <input aria-label="Inner field" />
        </Modal>
      </Modal>
    );
    fireEvent.input(screen.getByLabelText('Inner field'), { target: { value: 'x' } });
    const outerClose = screen.getAllByRole('button', { name: 'Close' })[0];
    fireEvent.click(outerClose);
    expect(onOuterClose).toHaveBeenCalledTimes(1);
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
