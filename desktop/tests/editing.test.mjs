import assert from 'node:assert/strict';
import test from 'node:test';

import { shortcutFor } from '../src/editing.js';

/**
 * T021 (079 WP-27): which keystrokes the window takes for itself.
 *
 * The right-click menu is drawn in the page now, so what is left in the shell is this one decision, kept as a pure function because it is the part that
 * is easy to widen by accident: a field with no selection cannot be cut, and Ctrl+A belongs to the page unless a field has focus.
 */

test('the shell takes Ctrl+C, V, X and A only where they mean what they say', () => {
  const key = (k, extra) => ({ type: 'keyDown', control: true, alt: false, meta: false, shift: false, key: k, ...extra });
  const inField = { editable: true, hasSelection: true };
  const inFieldNoSelection = { editable: true, hasSelection: false };
  const page = { editable: false, hasSelection: true };
  const nothing = { editable: false, hasSelection: false };

  assert.equal(shortcutFor(key('c'), inField), 'copy');
  assert.equal(shortcutFor(key('c'), page), 'copy', 'a selection on the page is copyable too');
  assert.equal(shortcutFor(key('c'), nothing), null);
  assert.equal(shortcutFor(key('x'), inField), 'cut');
  assert.equal(shortcutFor(key('x'), inFieldNoSelection), null, 'there is nothing to cut');
  assert.equal(shortcutFor(key('v'), inField), 'paste');
  assert.equal(shortcutFor(key('v'), page), null, 'paste needs a field');
  assert.equal(shortcutFor(key('a'), inField), 'selectAll');
  assert.equal(shortcutFor(key('a'), page), null, 'a grid that binds Ctrl+A to "select every row" keeps it');

  // Everything that is not this shell's business.
  assert.equal(shortcutFor(key('c', { shift: true }), inField), null, 'Ctrl+Shift+C is the page\'s');
  assert.equal(shortcutFor(key('v', { alt: true }), inField), null);
  assert.equal(shortcutFor(key('c', { meta: true }), inField), null);
  assert.equal(shortcutFor(key('c', { type: 'keyUp' }), inField), null, 'a key up is not a second command');
  assert.equal(shortcutFor(key('c', { control: false }), inField), null, 'a bare c is a letter somebody is typing');
  assert.equal(shortcutFor(key('b'), inField), null);
  assert.equal(shortcutFor(null, inField), null);
});
