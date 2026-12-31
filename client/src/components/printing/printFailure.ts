/**
 * #1185: a print that did not happen, as a value the call site can act on.
 *
 * The owner pressed print on the visits row and in the invoices panel and nothing happened at all - no dialog, no paper, no message
 * (2026-12-31, two screenshots). `printBlob` had two routes, the shell's window and a browser's hidden frame, and either could fail without
 * saying so: both returned the same nothing, so a call site could not tell "printed" from "did nothing" and nobody was told anything.
 *
 * This lives apart from `reportHeaders` on purpose: the call sites that have to say something (the visits row, the invoices panel) are in the
 * first download, and importing the module that builds the documents would bring the whole report group with them.
 */
export type PrintFailureReason = 'not_printed' | 'frame_unavailable';

export class PrintFailedError extends Error {
  readonly reason: PrintFailureReason;

  constructor(reason: PrintFailureReason) {
    super(`the document was not printed (${reason})`);
    this.name = 'PrintFailedError';
    this.reason = reason;
  }
}

/** The translation key that tells the person what happened, or `null` when the error is not a print failure. */
export const printFailureKey = (error: unknown): string | null =>
  error instanceof PrintFailedError ? `print.${error.reason}` : null;
