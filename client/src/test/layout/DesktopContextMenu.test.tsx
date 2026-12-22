import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DesktopContextMenu from '../../layout/DesktopContextMenu';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

/**
 * Owner 2026-12-22: the right-click menu the shell shows.
 *
 * What is tested here is everything a picture cannot show: the keys. The arrows move the highlight and skip what is disabled, Enter runs the
 * highlighted command, Escape closes and runs nothing, and the whole menu is operable with the mouse out of the picture. The mouse is tested too, but
 * it is the easy half.
 *
 * The shell is stubbed at its bridge, which is the one thing this environment cannot provide: `window.shellMenu` is put there by the desktop shell's
 * preload, and its absence is itself a case - in a browser the component renders nothing at all.
 */

interface ShellReport {
  x: number;
  y: number;
  prevented: boolean;
  editable: boolean;
  hasSelection: boolean;
  cell: string | null;
  row: string | null;
}

const report = (overrides: Partial<ShellReport> = {}): ShellReport => ({
  x: 120,
  y: 240,
  prevented: false,
  editable: false,
  hasSelection: false,
  cell: null,
  row: null,
  ...overrides,
});

const cellReport = report({ cell: 'A-102', row: 'A-102\tNadia Fathy\t120.00' });
const fieldReport = report({ editable: true, hasSelection: true });

let push: (value: ShellReport) => void;
const edit = vi.fn();
const copyText = vi.fn();

const install = () => {
  (window as unknown as { shellMenu?: unknown }).shellMenu = {
    onContextMenu: (callback: (value: ShellReport) => void) => {
      push = callback;
      return () => undefined;
    },
    edit,
    copyText,
  };
};

const open = async (value: ShellReport) => {
  const user = userEvent.setup();
  await act(async () => {
    push(value);
  });
  return user;
};

const menu = () => screen.getByRole('menu');
const items = () => screen.getAllByRole('menuitem');

describe('<DesktopContextMenu>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    edit.mockReset();
    copyText.mockReset();
    install();
  });

  afterEach(() => {
    delete (window as unknown as { shellMenu?: unknown }).shellMenu;
  });

  it('renders nothing in a browser, where there is no shell to report a right click', () => {
    delete (window as unknown as { shellMenu?: unknown }).shellMenu;
    renderPage(<DesktopContextMenu />);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('offers the four editing commands on a right click in a field, with their keys beside them', async () => {
    renderPage(<DesktopContextMenu />);
    await open(fieldReport);

    expect(menu()).toBeInTheDocument();
    expect(items().map((item) => item.textContent)).toEqual([
      expect.stringContaining('Cut'),
      expect.stringContaining('Copy'),
      expect.stringContaining('Paste'),
      expect.stringContaining('Select all'),
    ]);
    // The keys are shown, so somebody learns them while they work.
    expect(items()[0]).toHaveTextContent('Ctrl+X');
    expect(items()[1]).toHaveTextContent('Ctrl+C');
    expect(items()[2]).toHaveTextContent('Ctrl+V');
    expect(items()[3]).toHaveTextContent('Ctrl+A');
  });

  it('adds the cell and its row under a rule when the press was in a table', async () => {
    renderPage(<DesktopContextMenu />);
    await open(cellReport);

    expect(screen.getByRole('separator')).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Copy cell/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Copy row/ })).toBeInTheDocument();
  });

  it('does nothing at all when the page answered the right click itself', async () => {
    renderPage(<DesktopContextMenu />);
    await open(report({ prevented: true }));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('moves with the arrows, skips what is disabled, and runs the highlighted command on Enter', async () => {
    renderPage(<DesktopContextMenu />);
    const user = await open(report({ editable: true, hasSelection: false }));

    // Nothing selected: cut and copy are refused, so the arrows must not stop on them.
    expect(items()[0]).toHaveAttribute('aria-disabled', 'true');
    expect(items()[1]).toHaveAttribute('aria-disabled', 'true');

    // The first enabled command is highlighted on open - paste - and highlighted in the app's own accent, not the neutral grey.
    expect(items()[2].className).toContain('bg-primary-soft');
    expect(items()[0].className).not.toContain('bg-primary-soft');
    await user.keyboard('{Enter}');
    expect(edit).toHaveBeenCalledWith('paste');

    edit.mockReset();
    await open(report({ editable: true, hasSelection: false }));
    await user.keyboard('{ArrowDown}{Enter}');
    expect(edit).toHaveBeenCalledWith('selectAll');

    // And it wraps: down from the last enabled command is the first.
    edit.mockReset();
    await open(report({ editable: true, hasSelection: true }));
    await user.keyboard('{ArrowUp}{Enter}');
    expect(edit).toHaveBeenCalledWith('selectAll');
  });

  it('closes on Escape and runs nothing', async () => {
    renderPage(<DesktopContextMenu />);
    const user = await open(fieldReport);
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('menu')).toBeNull();
    expect(edit).not.toHaveBeenCalled();
    expect(copyText).not.toHaveBeenCalled();
  });

  it('copies the cell, and the row as tab-separated columns, from the menu', async () => {
    renderPage(<DesktopContextMenu />);
    const user = await open(cellReport);

    await user.click(screen.getByRole('menuitem', { name: /Copy cell/ }));
    expect(copyText).toHaveBeenLastCalledWith('A-102');

    await open(cellReport);
    await user.click(screen.getByRole('menuitem', { name: /Copy row/ }));
    expect(copyText).toHaveBeenLastCalledWith('A-102\tNadia Fathy\t120.00');
  });

  it('closes after a command runs, so the menu is not left over the page', async () => {
    renderPage(<DesktopContextMenu />);
    const user = await open(fieldReport);

    await user.keyboard('{Enter}');
    expect(edit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('shows the commands in Arabic when the app is in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<DesktopContextMenu />);
    await open(fieldReport);

    expect(items()[1]).toHaveTextContent('نسخ');
    await switchLanguage('en');
  });
});
