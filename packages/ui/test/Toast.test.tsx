import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { ToastProvider, useToast, MAX_TOASTS, MAX_PAUSE_MS } from '../src/Toast';
import { Modal } from '../src/Modal';
import { switchLanguage } from './setup';

const Trigger = ({ count = 1, duration }: { count?: number; duration?: number }) => {
  const { show } = useToast();
  return (
    <button
      type="button"
      onClick={() => {
        for (let i = 0; i < count; i++) show({ variant: 'success', message: `msg ${i}`, duration });
      }}
    >
      fire
    </button>
  );
};

describe('toasts', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('renders in a polite status region and auto-dismisses after the duration', () => {
    render(
      <ToastProvider>
        <Trigger duration={1000} />
      </ToastProvider>
    );
    const region = screen.getByRole('status');
    expect(region).toHaveAttribute('aria-live', 'polite');
    fireEvent.click(screen.getByText('fire'));
    expect(screen.getByText('msg 0')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1001));
    expect(screen.queryByText('msg 0')).toBeNull();
  });

  it('clears its auto-dismiss timers when the provider unmounts', () => {
    const { unmount } = render(
      <ToastProvider>
        <Trigger count={2} duration={1000} />
      </ToastProvider>
    );
    fireEvent.click(screen.getByText('fire'));
    expect(vi.getTimerCount()).toBe(2);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('has a separate translated close button and does not dismiss on body click', () => {
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>
    );
    fireEvent.click(screen.getByText('fire'));
    fireEvent.click(screen.getByText('msg 0'));
    expect(screen.getByText('msg 0')).toBeInTheDocument();
    expect(screen.getByText('msg 0').parentElement).not.toHaveAttribute('role', 'button');
    fireEvent.click(within(screen.getByRole('status')).getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('msg 0')).toBeNull();
  });

  it('labels the close button in Arabic when the language changes', async () => {
    render(<ToastProvider><Trigger /></ToastProvider>);
    fireEvent.click(screen.getByText('fire'));
    await act(() => switchLanguage('ar'));
    expect(screen.getByRole('button', { name: 'إغلاق' })).toBeInTheDocument();
  });

  it(`keeps at most ${MAX_TOASTS}, dropping the oldest`, () => {
    render(
      <ToastProvider>
        <Trigger count={7} />
      </ToastProvider>
    );
    fireEvent.click(screen.getByText('fire'));
    expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(MAX_TOASTS);
    expect(screen.queryByText('msg 0')).toBeNull();
    expect(screen.queryByText('msg 1')).toBeNull();
    expect(screen.getByText('msg 6')).toBeInTheDocument();
  });

  it('renders toasts inside an open modal so they stay visible and dismissable (013 K2)', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <ToastProvider>
        <Modal open onClose={onClose} title="Dialog">
          <Trigger />
        </Modal>
      </ToastProvider>
    );
    fireEvent.click(screen.getByText('fire'));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toContainElement(screen.getByText('msg 0'));
    fireEvent.click(within(screen.getByRole('status')).getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('msg 0')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    rerender(
      <ToastProvider>
        <Modal open={false} onClose={onClose} title="Dialog">
          <Trigger />
        </Modal>
      </ToastProvider>
    );
    expect(screen.getByRole('status').closest('dialog')).toBeNull();
  });

  it('owns only the box it draws in, so the rest of its corner stays clickable', () => {
    // Issue #31: the region is a 360 px column pinned to the bottom-end corner, and inside a modal it portals into the
    // dialog, so the column sits over that dialog own footer. With no pointer-events of its own it took every click in
    // that column out of service - gaps and padding included - and a submit button underneath it was unclickable for a
    // whole timeout. The region must not receive events; each card must, or Close, the action and the pause stop working.
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>
    );
    const region = screen.getByRole('status');
    expect(region.className).toContain('pointer-events-none');
    fireEvent.click(screen.getByText('fire'));
    const card = screen.getByText('msg 0').closest('[data-variant]');
    expect(card).not.toBeNull();
    expect(card!.className).toContain('pointer-events-auto');
    // `Node.contains` is inclusive - `a.contains(a)` is true - so `contains` alone would pass if the card and the region
    // were the same element, which is exactly the defect this case exists to catch. Identity is what rules it out.
    expect(card).not.toBe(region);
    expect(region.querySelector('[data-variant]')).toBe(card);
  });

  it('pauses the remaining duration while hovered or focused', () => {
    render(<ToastProvider><Trigger duration={1000} /></ToastProvider>);
    fireEvent.click(screen.getByText('fire'));
    const toast = screen.getByText('msg 0').parentElement!;
    act(() => vi.advanceTimersByTime(400));
    fireEvent.mouseEnter(toast);
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByText('msg 0')).toBeInTheDocument();
    fireEvent.mouseLeave(toast);
    act(() => vi.advanceTimersByTime(300));
    fireEvent.focusIn(screen.getByRole('button', { name: 'Close' }));
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByText('msg 0')).toBeInTheDocument();
    fireEvent.focusOut(screen.getByRole('button', { name: 'Close' }));
    act(() => vi.advanceTimersByTime(301));
    expect(screen.queryByText('msg 0')).toBeNull();
  });

  it('dismisses a toast whose pointer never leaves, one remaining life after the cap', () => {
    render(<ToastProvider><Trigger duration={1000} /></ToastProvider>);
    fireEvent.click(screen.getByText('fire'));
    const toast = screen.getByText('msg 0').parentElement!;
    // The pointer arrives at 60% of the life and stays - the state that pinned a toast for 30 s in the e2e suite
    // (issue #31). Hovering at t=0 would not distinguish a cap that re-arms the remainder from one that re-arms the
    // whole life; 400 ms are left here, so the two differ by 600 ms.
    act(() => vi.advanceTimersByTime(600));
    fireEvent.mouseEnter(toast);
    act(() => vi.advanceTimersByTime(MAX_PAUSE_MS - 1));
    expect(screen.getByText('msg 0')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(400));
    expect(screen.getByText('msg 0')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByText('msg 0')).toBeNull();
  });

  it('gives focus back when the cap dismisses a toast that holds it', () => {
    render(<ToastProvider><Trigger duration={1000} /></ToastProvider>);
    const fire = screen.getByText('fire');
    fire.focus();
    fireEvent.click(fire);
    const close = screen.getByRole('button', { name: 'Close' });
    // The keyboard user tabs into the toast: real focus moves, and the element that had it is the one to give it back to.
    // `close.focus()` is load-bearing - the restore only fires when focus is actually inside the toast at dismissal, so a
    // test that dispatches focusIn with a relatedTarget without moving document.activeElement would see the guard decline
    // and read that as a broken restore.
    close.focus();
    fireEvent.focusIn(close, { relatedTarget: fire });
    act(() => vi.advanceTimersByTime(MAX_PAUSE_MS + 1000));
    expect(screen.queryByText('msg 0')).toBeNull();
    expect(document.activeElement).toBe(fire);
  });
});

describe('toast action (015 R16)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const Actor = ({ onAction, duration }: { onAction: () => void; duration?: number }) => {
    const { show } = useToast();
    return (
      <button type="button" onClick={() => show({ variant: 'info', message: 'moved', duration, action: { label: 'Undo', onClick: onAction } })}>
        go
      </button>
    );
  };

  it('runs the action once and dismisses', () => {
    const onAction = vi.fn();
    render(<ToastProvider><Actor onAction={onAction} /></ToastProvider>);
    fireEvent.click(screen.getByText('go'));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('moved')).toBeNull();
  });

  it('activates from the keyboard without the body handler double-firing', () => {
    const onAction = vi.fn();
    render(<ToastProvider><Actor onAction={onAction} /></ToastProvider>);
    fireEvent.click(screen.getByText('go'));
    const btn = screen.getByRole('button', { name: 'Undo' });
    fireEvent.keyDown(btn, { key: 'Enter' });
    expect(screen.getByText('moved')).toBeInTheDocument();
    fireEvent.click(btn); // browsers turn Enter on a button into a click
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('moved')).toBeNull();
  });

  it('the close button dismisses without running the action', () => {
    const onAction = vi.fn();
    render(<ToastProvider><Actor onAction={onAction} /></ToastProvider>);
    fireEvent.click(screen.getByText('go'));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.queryByText('moved')).toBeNull();
  });

  it('honours a 10 000 ms duration', () => {
    render(<ToastProvider><Actor onAction={vi.fn()} duration={10000} /></ToastProvider>);
    fireEvent.click(screen.getByText('go'));
    act(() => vi.advanceTimersByTime(9999));
    expect(screen.getByText('moved')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(2));
    expect(screen.queryByText('moved')).toBeNull();
  });
});
