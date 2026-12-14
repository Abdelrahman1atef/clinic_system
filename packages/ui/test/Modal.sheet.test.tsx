import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Modal, type ModalProps } from '../src';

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

  // 6ccd56d1 ("fix(ui): size dialogs to their content") replaced `inset-0 m-auto` around a fixed 80vh box with
  // `mx-auto` + `top-1/2` + `-translate-y-1/2` around a content-sized box. The intent it was written for is unchanged and
  // is what this case guards: the dialog is centred in both axes, and it does not stretch to the viewport. jsdom does no
  // layout, so the classes are the only place those two properties exist; each assertion below names the one it stands for.
  it('keeps the default dialog centred in both axes and sized to its content', () => {
    render(
      <Modal open onClose={() => undefined} title="Plain">
        x
      </Modal>
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('data-variant', 'dialog');
    // Centred horizontally: auto margins on both sides, not pinned to an edge.
    expect(dialog).toHaveClass('mx-auto');
    // Centred vertically: the top edge sits at the middle and the box is pulled back by half its own height.
    expect(dialog).toHaveClass('top-1/2');
    expect(dialog).toHaveClass('-translate-y-1/2');
    // Content-sized, not viewport-sized: it grows with its content inside a cap, and it never fills the screen height.
    expect(dialog).toHaveClass('h-auto');
    expect(dialog).toHaveClass('max-h-[calc(100dvh-2rem)]');
    expect(dialog).not.toHaveClass('h-full');
    expect(dialog).not.toHaveClass('h-[min(80vh,56rem)]');
    // Still inset from the side edges rather than edge-to-edge.
    expect(dialog).toHaveClass('w-[calc(100%-40px)]');
  });
});
