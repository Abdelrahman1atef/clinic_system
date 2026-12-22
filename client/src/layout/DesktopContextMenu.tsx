import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ContextMenu, type ContextMenuItem } from '../components/ui';

/**
 * Owner 2026-12-22: the right-click menu, for the desktop shell.
 *
 * The shell cannot see the page: it does not know whether the field under the cursor takes text, whether anything is selected, or what a table cell
 * holds. The page does, so the shell's preload reads it at the moment of the right click and hands it over, and this component turns it into commands.
 * Mounted once, next to the theme and print syncs, so every screen has it and no screen has to know about it.
 *
 * **In a browser there is no bridge and this renders nothing.** That is deliberate: a browser has its own context menu, and one drawn by the app would
 * sit on top of it and take away the things only the browser offers - open in a new tab, inspect, spell-check. The hosted build keeps its browser
 * menu; the shell gets this one.
 */

interface ShellReport {
  x: number;
  y: number;
  /** The page answered the event itself - a component that does not want a menu says so, and nothing is drawn. */
  prevented: boolean;
  editable: boolean;
  hasSelection: boolean;
  cell: string | null;
  row: string | null;
}

interface ShellBridge {
  onContextMenu: (callback: (report: ShellReport) => void) => () => void;
  edit: (command: 'cut' | 'copy' | 'paste' | 'selectAll') => void;
  copyText: (text: string) => void;
}

const bridge = (): ShellBridge | undefined => (window as unknown as { shellMenu?: ShellBridge }).shellMenu;

const DesktopContextMenu = () => {
  const { t } = useTranslation();
  const [open, setOpen] = useState<{ x: number; y: number; report: ShellReport } | null>(null);
  const shell = bridge();

  useEffect(() => {
    if (shell === undefined) return undefined;
    return shell.onContextMenu((report) => {
      // The page answered it. A chart that suppresses right click on purpose must not get a menu on top of its own.
      if (report.prevented === true) {
        setOpen(null);
        return;
      }
      setOpen({ x: report.x, y: report.y, report });
    });
  }, [shell]);

  const items = useMemo<ContextMenuItem[]>(() => {
    if (open === null) return [];
    const { report } = open;
    const list: ContextMenuItem[] = [
      { id: 'cut', label: t('contextMenu.cut'), shortcut: 'Ctrl+X', disabled: !(report.editable && report.hasSelection) },
      { id: 'copy', label: t('contextMenu.copy'), shortcut: 'Ctrl+C', disabled: !report.hasSelection },
      { id: 'paste', label: t('contextMenu.paste'), shortcut: 'Ctrl+V', disabled: !report.editable },
      { id: 'selectAll', label: t('contextMenu.select_all'), shortcut: 'Ctrl+A' },
    ];
    // The table half, below a rule: it is the reason a person right-clicks a patient number, and it is what puts a row into a spreadsheet as
    // columns rather than as one line of text.
    if (report.cell !== null) {
      list.push({ id: 'copyCell', label: t('contextMenu.copy_cell'), separatorBefore: true });
    }
    if (report.row !== null) {
      list.push({ id: 'copyRow', label: t('contextMenu.copy_row'), separatorBefore: report.cell === null });
    }
    return list;
  }, [open, t]);

  if (shell === undefined) return null;

  const onSelect = (id: string) => {
    if (open === null) return;
    const { report } = open;
    switch (id) {
      case 'cut':
      case 'copy':
      case 'paste':
      case 'selectAll':
        // The editing commands are the window's, not the page's: Electron performs them on the focused field, which is the only way paste works at
        // all - a page cannot read the clipboard without a permission this shell does not grant.
        shell.edit(id);
        break;
      case 'copyCell':
        if (report.cell !== null) shell.copyText(report.cell);
        break;
      case 'copyRow':
        if (report.row !== null) shell.copyText(report.row);
        break;
      default:
        break;
    }
  };

  return (
    <ContextMenu
      open={open !== null}
      at={open === null ? null : { x: open.x, y: open.y }}
      items={items}
      label={t('contextMenu.label')}
      onSelect={onSelect}
      onClose={() => setOpen(null)}
    />
  );
};

export default DesktopContextMenu;
