import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { printDecision } = require('../src/print-decision.js');

/**
 * #1185 (owner 2026-12-31): "the print did nothing". The handler answered `printed: true` whenever `Start-Process -Verb Print` exited 0, deleted the
 * only copy of the document and told the page it had printed - so a machine with no printer, or a handler that exits without printing, left the person
 * with nothing on paper, nothing on screen and nothing to act on.
 *
 * These are the two questions the shell can actually answer, and what it says for each answer.
 */
test('a machine with no default printer is not a print: the document is opened instead', () => {
  assert.deepEqual(printDecision({ hasDefaultPrinter: false, verbFailed: true }), { printed: false, opened: true, reason: 'no_default_printer' });
  // Even if the verb somehow reports success, there is no printer it could have reached.
  assert.deepEqual(printDecision({ hasDefaultPrinter: false, verbFailed: false }), { printed: false, opened: true, reason: 'no_default_printer' });
});

test('a print verb that failed is not a print: the document is opened instead', () => {
  assert.deepEqual(printDecision({ hasDefaultPrinter: true, verbFailed: true }), { printed: false, opened: true, reason: 'print_verb_failed' });
});

test('a printer took the document: nothing is opened, and nothing is claimed beyond the hand-off', () => {
  assert.deepEqual(printDecision({ hasDefaultPrinter: true, verbFailed: false }), { printed: true, opened: false, reason: null });
});
