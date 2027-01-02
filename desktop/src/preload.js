/**
 * The only bridges between the page and the app.
 *
 * `clinic` is the certificate page's (T021, 079 WP-27): four named commands and nothing else - no `invoke` that takes a channel name from the page,
 * no `require`, no filesystem. That page is one file with no framework and no build step, and it decides nothing: it renders what these return.
 * `retryAddress` is the address page's one command (#1244): it asks the shell to read the record again, and the shell - not the page - decides what
 * happens next.
 *
 * `shellMenu` is the rest of the shell's page, and every entry is there because a page cannot do it. The context menu is drawn in the page (owner
 * 2026-12-22), so the shell hands over what only it can see - where the right click landed, whether a field has focus and a selection, the cell or row
 * under the cursor - and performs the commands a page cannot: cut, copy and paste on the focused field, writing text to the clipboard without a
 * permission this shell does not grant, and printing a document the app built.
 *
 * One message goes the other way: `shell:edit-state`, because the editing keys belong to the window. `Menu.setApplicationMenu(null)` removes the
 * application menu's roles with the menu bar, so Ctrl+C, Ctrl+V, Ctrl+X and Ctrl+A have to be handled where the keystroke lands, and the window needs
 * to know whether a field has focus and a selection before it acts.
 *
 * Printing takes the bytes rather than a URL: a `blob:` URL belongs to this renderer and the window cannot read it. The page's own route to a printer
 * - a hidden iframe with the PDF in it, and `contentWindow.print()` - is a browser's, and Electron does not implement it for a PDF: the call returns,
 * throws nothing and prints nothing. A browser has no `shellMenu` and keeps its own route.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('clinic', {
  report: () => ipcRenderer.invoke('ca:report'),
  install: () => ipcRenderer.invoke('ca:install'),
  remove: () => ipcRenderer.invoke('ca:remove'),
  open: () => ipcRenderer.invoke('ca:open'),
  retryAddress: () => ipcRenderer.invoke('shell:address-retry'),
  // The certificate page, saying it drew the line about an address repair. The shell writes its once-per-computer marker from this, not from the
  // repair itself, so a page that failed to render does not lose the notice.
  repairNoticeShown: () => ipcRenderer.invoke('shell:repair-notice-shown'),
});

/** The fields a person types into. A contenteditable is one too, whatever its value says. */
const EDITABLE = 'input, textarea, [contenteditable=""], [contenteditable="true"]';

const hasFocus = () => {
  const active = document.activeElement;
  if (active === null || active.closest === undefined || active.closest === null) return false;
  return active.closest(EDITABLE) !== null;
};

/**
 * Is there a selection to copy? `window.getSelection()` answers for the page's own text; an input keeps its selection on itself, and asks nothing of
 * the window, so the two are checked separately - a shell that only asked the window would refuse to copy out of every field.
 */
const hasSelection = () => {
  const selected = window.getSelection();
  if (selected !== null && String(selected) !== '') return true;
  const active = document.activeElement;
  if (active === null || active.selectionStart === undefined || active.selectionEnd === undefined) return false;
  return active.selectionStart !== active.selectionEnd;
};

// Only what changed, and only when it changed: `selectionchange` fires on every caret move, and a message per keystroke is a message the shell has to
// read on the thread that draws the window.
let reported = '';
const reportEditState = () => {
  const state = { editable: hasFocus(), hasSelection: hasSelection() };
  const key = `${state.editable}/${state.hasSelection}`;
  if (key === reported) return;
  reported = key;
  ipcRenderer.send('shell:edit-state', state);
};

for (const event of ['focusin', 'focusout', 'keyup', 'mouseup']) {
  document.addEventListener(event, reportEditState, true);
}
document.addEventListener('selectionchange', reportEditState);
reportEditState();

/** The text of the table cell under a point, or null when the point is not in one. */
const cellText = (element) => {
  if (element === null || element.closest === undefined || element.closest === null) return null;
  const cell = element.closest('td, th');
  if (cell === null) return null;
  return cell.innerText.trim();
};

/**
 * The whole row, as tab-separated text: the reason to copy a row is to paste it into a spreadsheet, and a spreadsheet reads a tab as a new column.
 */
const rowText = (element) => {
  if (element === null || element.closest === undefined || element.closest === null) return null;
  const row = element.closest('tr');
  if (row === null) return null;
  return Array.from(row.cells)
    .map((cell) => cell.innerText.trim())
    .join('\t');
};

/**
 * What the page's own menu listens to, and the commands it cannot perform itself.
 *
 * The menu is drawn in the page (owner 2026-12-22), so the shell's job here is to hand over what only the shell can see and to perform the commands a
 * page cannot: cut, copy and paste act on the focused field through the window, writing text to the clipboard needs no permission this way, and a
 * document is printed by the window because Electron does not implement `contentWindow.print()` for a PDF. `onContextMenu` returns the function that
 * stops listening, so a component that mounts and unmounts leaves nothing behind.
 */
const menuListeners = new Set();

contextBridge.exposeInMainWorld('shellMenu', {
  onContextMenu: (callback) => {
    menuListeners.add(callback);
    return () => menuListeners.delete(callback);
  },
  edit: (command) => ipcRenderer.invoke('shell:edit', String(command)),
  copyText: (text) => ipcRenderer.invoke('shell:clipboard', String(text)),
  // The bytes, not a URL: a `blob:` URL belongs to this renderer and the window cannot read it.
  print: (bytes, filename) => ipcRenderer.invoke('shell:print', { bytes, filename }),
});

window.addEventListener(
  'contextmenu',
  (event) => {
    const x = event.clientX;
    const y = event.clientY;
    // After the page's own handlers have run, not before: a component that calls `preventDefault` has said it does not want a menu, and the page has
    // to hear that rather than guess. `document.elementFromPoint` is what the cursor was actually over - the event's target is the element the page's
    // listeners were bound to, which is not the same thing.
    setTimeout(() => {
      const target = document.elementFromPoint(x, y);
      const report = {
        x,
        y,
        prevented: event.defaultPrevented === true,
        editable: hasFocus(),
        hasSelection: hasSelection(),
        cell: cellText(target),
        row: rowText(target),
      };
      for (const listener of menuListeners) listener(report);
    }, 0);
  },
  true,
);
