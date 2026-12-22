/**
 * T021 (079 WP-27): the four editing keys a shell with no menu bar loses.
 *
 * They stopped when `Menu.setApplicationMenu(null)` removed the menu bar: in Electron the editing accelerators are registered by the application menu's
 * roles, so a window with no menu has no accelerators, and a keystroke the page does not handle itself does nothing at all. That is why Ctrl+C, V, X and
 * A worked in the fields the app implemented them for and nowhere else.
 *
 * The right-click menu is the app's own now, drawn in the page, so what is left here is the decision about which keystrokes the window takes for itself
 * before the page sees them - kept as a pure function because it is the part that is easy to widen by accident.
 */

/**
 * Which editing command a keystroke is, or null for everything else.
 *
 * Only the four the menu also offers, only with Control and nothing else held - Ctrl+Shift+C and Ctrl+Alt+V belong to the page - and only where the
 * command means what it says: cut and paste need a field, copy needs something selected, and select-all is left to the page unless a field has focus,
 * because a grid that binds Ctrl+A to "select every row" means it.
 */
function shortcutFor(input, state) {
  if (input === null || input === undefined) return null;
  if (input.type !== 'keyDown') return null;
  if (input.control !== true || input.alt === true || input.meta === true || input.shift === true) return null;
  const key = String(input.key === undefined ? '' : input.key).toLowerCase();
  const editable = state !== null && state !== undefined && state.editable === true;
  const hasSelection = state !== null && state !== undefined && state.hasSelection === true;
  switch (key) {
    case 'c':
      return editable || hasSelection ? 'copy' : null;
    case 'x':
      return editable && hasSelection ? 'cut' : null;
    case 'v':
      return editable ? 'paste' : null;
    case 'a':
      return editable ? 'selectAll' : null;
    default:
      return null;
  }
}

module.exports = { shortcutFor };
