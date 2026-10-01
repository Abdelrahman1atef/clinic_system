import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Modal, type ModalProps } from '../../components/ui';

const Harness = (props: Partial<ModalProps>) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Tooth history
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Tooth 14" variant="sheet" {...props}>
        <p>entries</p>
      </Modal>
    </>
  );
};

/** 021 ui contract §3: the side sheet used by the tooth history drawer, the pre-visit panel and the queue. */
describe('<Modal variant="sheet">', () => {
  it('is a full-height panel on the end side', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Tooth history' }));
    const dialog = screen.getByRole('dialog', { name: 'Tooth 14' });
    expect(dialog).toHaveAttribute('data-variant', 'sheet');
    expect(dialog).toHaveAttribute('data-side', 'end');
    expect(dialog).toHaveClass('inset-y-0', 'end-0', 'h-full');
    expect(dialog).not.toHaveClass('m-auto');
    expect(dialog).not.toHaveClass('start-0');
  });

  it('can sit on the start side (the navigation drawer)', async () => {
    render(<Harness side="start" />);
    await userEvent.click(screen.getByRole('button', { name: 'Tooth history' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('data-side', 'start');
    expect(dialog).toHaveClass('start-0');
    expect(dialog).not.toHaveClass('end-0');
  });

  it('scrolls its body, not the whole sheet', async () => {
    render(<Harness footer={<span>footer</span>} />);
    await userEvent.click(screen.getByRole('button', { name: 'Tooth history' }));
    expect(screen.getByText('entries').parentElement).toHaveClass('overflow-y-auto', 'flex-1');
    expect(screen.getByText('footer')).toBeInTheDocument();
  });

  it('gives the focus back to the opener when it closes', async () => {
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Tooth history' });
    await userEvent.click(opener);
    // the click moves the focus onto the Close button, which then leaves the page with the dialog
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('does not pull the focus back when it has already moved elsewhere', async () => {
    render(
      <>
        <Harness />
        <button type="button">Next field</button>
      </>
    );
    await userEvent.click(screen.getByRole('button', { name: 'Tooth history' }));
    screen.getByRole('button', { name: 'Next field' }).focus();
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Next field' })).toHaveFocus();
  });

  it('leaves the default dialog centred', () => {
    render(
      <Modal open onClose={() => undefined} title="Plain">
        x
      </Modal>
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('data-variant', 'dialog');
    expect(dialog).toHaveClass('m-auto');
    expect(dialog).not.toHaveClass('h-full');
  });
});
