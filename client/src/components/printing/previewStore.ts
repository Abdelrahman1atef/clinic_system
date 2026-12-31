/**
 * #448: the print preview, as a place to put the document between building it and printing it.
 *
 * `printPdf` is a plain function called from click handlers, so it has no React context of its own and cannot open a dialog by itself. This is the
 * smallest thing that lets it ask the app to show one: a single slot, and a subscription the dialog renders from. One preview at a time is the
 * product's shape rather than a simplification - two documents open at once would be two print buttons and no way to tell which is which.
 */
export interface PrintPreview {
  blob: Blob;
  fileName: string;
  /**
   * #1185: why the document is back on screen after a print that did not happen. The dialog closes before it prints, so a print the shell could not
   * complete would leave the person with nothing at all; the document is reopened with this sentence on it instead.
   */
  notice?: string;
}

let current: PrintPreview | null = null;
const listeners = new Set<() => void>();

const announce = (): void => {
  for (const listener of listeners) listener();
};

/** Show a document. Replaces one already open, which is what a second Print press means. */
export const openPreview = (preview: PrintPreview): void => {
  current = preview;
  announce();
};

/** Close it. Nothing is printed here: closing without printing is the case this exists to keep honest. */
export const closePreview = (): void => {
  current = null;
  announce();
};

export const subscribePreview = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const currentPreview = (): PrintPreview | null => current;
