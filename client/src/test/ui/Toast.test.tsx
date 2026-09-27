import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ToastProvider, useToast, MAX_TOASTS } from '../../components/ui/Toast';
import { Modal } from '../../components/ui/Modal';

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

  it('dismisses on click', () => {
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>
    );
    fireEvent.click(screen.getByText('fire'));
    fireEvent.click(screen.getByText('msg 0'));
    expect(screen.queryByText('msg 0')).toBeNull();
  });

  it(`keeps at most ${MAX_TOASTS}, dropping the oldest`, () => {
    render(
      <ToastProvider>
        <Trigger count={7} />
      </ToastProvider>
    );
    fireEvent.click(screen.getByText('fire'));
    expect(screen.getAllByRole('button', { name: /msg/ })).toHaveLength(MAX_TOASTS);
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
    fireEvent.click(screen.getByText('msg 0'));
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
});
