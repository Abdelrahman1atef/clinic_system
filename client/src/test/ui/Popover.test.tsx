import { describe, it, expect, vi, afterEach } from 'vitest';
import { useRef, useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Modal, Popover, type PopoverPlacement } from '../../components/ui';
import { popoverPosition } from '../../components/ui/popoverPosition';
import { switchLanguage } from '../setup';

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

const ANCHOR = rect(400, 100, 80, 30);
const PANEL = rect(0, 0, 200, 120);

/** jsdom has no layout: the anchor and the panel report fixed boxes. */
const mockLayout = () =>
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.testid === 'anchor') return ANCHOR;
    if (this.dataset.popover !== undefined) return PANEL;
    return rect(0, 0, 0, 0);
  });

const Harness = ({ placement, trapFocus, onClose }: { placement?: PopoverPlacement; trapFocus?: boolean; onClose?: () => void }) => {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button type="button" ref={anchor} data-testid="anchor" onClick={() => setOpen((o) => !o)}>
        Menu
      </button>
      <Popover
        open={open}
        onClose={() => {
          setOpen(false);
          onClose?.();
        }}
        anchor={anchor}
        label="User menu"
        placement={placement}
        trapFocus={trapFocus}
      >
        <button type="button">Profile</button>
        <button type="button">Sign out</button>
      </Popover>
      <p>outside</p>
    </>
  );
};

const panel = () => screen.getByRole('dialog', { name: 'User menu' });

afterEach(() => vi.restoreAllMocks());

/** 021 research R17, ui contract §1. */
describe('<Popover>', () => {
  it('renders nothing while closed', () => {
    render(<Harness />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens under its anchor, aligned to the anchor start, and takes focus', async () => {
    mockLayout();
    render(<Harness />);
    await userEvent.click(screen.getByTestId('anchor'));
    expect(panel()).toHaveAttribute('data-placement', 'bottom');
    expect(panel().style.left).toBe('400px');
    expect(panel().style.top).toBe('134px'); // anchor bottom 130 + 4 gap
    expect(panel()).toHaveFocus();
  });

  it('anchors to a point (e.g. a tap on a tooth)', () => {
    mockLayout();
    render(
      <Popover open onClose={() => undefined} anchor={{ x: 300, y: 200 }} label="Tooth actions">
        x
      </Popover>
    );
    const el = screen.getByRole('dialog', { name: 'Tooth actions' });
    expect(el.style.left).toBe('300px');
    expect(el.style.top).toBe('204px');
  });

  it('closes on Escape and gives the focus back to its anchor', async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await userEvent.click(screen.getByTestId('anchor'));
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('anchor')).toHaveFocus();
  });

  it('closes on an outside press, not on a press inside it or on its anchor', async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await userEvent.click(screen.getByTestId('anchor'));
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Profile' }));
    fireEvent.mouseDown(screen.getByTestId('anchor'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByText('outside'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'User menu' })).toBeNull();
  });

  it('renders on the page when no modal is open, and inside the top-most open Modal otherwise', () => {
    const { unmount } = render(
      <Popover open onClose={() => undefined} anchor={{ x: 0, y: 0 }} label="On page">
        x
      </Popover>
    );
    expect(screen.getByRole('dialog', { name: 'On page' }).parentElement).toBe(document.body);
    unmount();

    render(
      <>
        <Modal open onClose={() => undefined} title="Booking">
          body
        </Modal>
        <Popover open onClose={() => undefined} anchor={{ x: 0, y: 0 }} label="Above modal">
          x
        </Popover>
      </>
    );
    const modal = screen.getByRole('dialog', { name: 'Booking' });
    expect(modal.contains(screen.getByRole('dialog', { name: 'Above modal' }))).toBe(true);
  });

  it('Escape closes the popover only, not the Modal under it', async () => {
    const closeModal = vi.fn();
    const closePopover = vi.fn();
    render(
      <Modal open onClose={closeModal} title="Booking">
        <Popover open onClose={closePopover} anchor={{ x: 0, y: 0 }} label="Above modal">
          x
        </Popover>
      </Modal>
    );
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    screen.getByRole('dialog', { name: 'Above modal' }).dispatchEvent(event);
    expect(closePopover).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true); // the browser then skips the dialog's own "cancel"
    expect(closeModal).not.toHaveBeenCalled();
  });

  it('keeps Tab inside when trapFocus is set', async () => {
    render(<Harness trapFocus />);
    await userEvent.click(screen.getByTestId('anchor'));
    screen.getByRole('button', { name: 'Sign out' }).focus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Profile' })).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Sign out' })).toHaveFocus();
  });

  it('places logically: in Arabic the start side is the right and the panel aligns to the anchor right edge', async () => {
    await switchLanguage('ar');
    mockLayout();
    const { unmount } = render(<Harness />);
    await userEvent.click(screen.getByTestId('anchor'));
    expect(panel().style.left).toBe('280px'); // anchor right 480 − panel width 200
    unmount();

    render(<Harness placement="start" />);
    await userEvent.click(screen.getByTestId('anchor'));
    expect(panel()).toHaveAttribute('data-placement', 'start');
    expect(panel().style.left).toBe('484px'); // right of the anchor
  });
});

describe('popoverPosition', () => {
  const viewport = { width: 1024, height: 768 };
  const size = { width: 200, height: 120 };
  const anchor = { left: 400, top: 100, right: 480, bottom: 130 };

  it('places on each logical side in a left-to-right page', () => {
    expect(popoverPosition({ anchor, size, viewport, placement: 'bottom', rtl: false })).toEqual({ left: 400, top: 134, placement: 'bottom' });
    const lower = { left: 400, top: 300, right: 480, bottom: 330 };
    expect(popoverPosition({ anchor: lower, size, viewport, placement: 'top', rtl: false })).toEqual({ left: 400, top: 176, placement: 'top' });
    expect(popoverPosition({ anchor, size, viewport, placement: 'end', rtl: false })).toEqual({ left: 484, top: 100, placement: 'end' });
    expect(popoverPosition({ anchor, size, viewport, placement: 'start', rtl: false })).toEqual({ left: 196, top: 100, placement: 'start' });
  });

  it('mirrors start and end in a right-to-left page', () => {
    expect(popoverPosition({ anchor, size, viewport, placement: 'start', rtl: true })).toEqual({ left: 484, top: 100, placement: 'start' });
    expect(popoverPosition({ anchor, size, viewport, placement: 'end', rtl: true })).toEqual({ left: 196, top: 100, placement: 'end' });
    expect(popoverPosition({ anchor, size, viewport, placement: 'bottom', rtl: true }).left).toBe(280);
  });

  it('flips to the opposite side when the chosen one has no room, and stays inside the viewport', () => {
    const low = { left: 400, top: 700, right: 480, bottom: 730 };
    expect(popoverPosition({ anchor: low, size, viewport, placement: 'bottom', rtl: false })).toEqual({ left: 400, top: 576, placement: 'top' });
    const edge = { left: 980, top: 100, right: 1020, bottom: 130 };
    expect(popoverPosition({ anchor: edge, size, viewport, placement: 'bottom', rtl: false }).left).toBe(816); // 1024 − 200 − 8 margin
    const start = { left: 2, top: 100, right: 40, bottom: 130 };
    expect(popoverPosition({ anchor: start, size, viewport, placement: 'start', rtl: false })).toEqual({ left: 44, top: 100, placement: 'end' });
  });
});
