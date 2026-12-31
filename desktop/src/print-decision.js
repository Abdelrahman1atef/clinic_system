/**
 * #1185 (owner 2026-12-31): what a print actually did, decided in one place so it can be read and tested without a printer.
 *
 * The old handler treated `Start-Process -Verb Print` exiting 0 as "the printer has it": it deleted the only copy of the document and answered
 * `{printed: true}`. An exit code says the process started, not that paper came out - on a machine with no default printer, or with a handler that
 * exits 0 without printing, the person got nothing on paper, nothing on screen, and no way to tell. So the handler asks the two questions it can
 * actually answer before it claims anything:
 *
 * - **Is there a printer at all?** No default printer means no silent print, and the document is opened instead.
 * - **Did the print verb fail?** A non-zero exit is a failure, and the document is opened instead.
 *
 * When both answers are good the document was handed to the operating system's print verb, and that is as much as this shell can know. It reports
 * `printed: true` for that and keeps the answer honest by not deleting the file until the sweep takes it.
 */
function printDecision({ hasDefaultPrinter, verbFailed }) {
  if (!hasDefaultPrinter) return { printed: false, opened: true, reason: 'no_default_printer' };
  if (verbFailed) return { printed: false, opened: true, reason: 'print_verb_failed' };
  return { printed: true, opened: false, reason: null };
}

module.exports = { printDecision };
