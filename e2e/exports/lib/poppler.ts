import { execFileSync } from 'node:child_process';

/**
 * #511: the second reader. pdf.js returns Arabic as it was drawn and scrambles words that are drawn correctly, so on its
 * own it cannot tell a file whose text layer is wrong from a word it read badly. poppler shares no code with it, and when
 * the two agree with each other and disagree with the document's own wording, the file is wrong - that is what made the
 * transposed tax number a fact rather than a suspicion.
 *
 * Returns null when the binary is absent, and the caller must fail on that rather than skip: a round trip that cannot
 * compare is not a round trip that passed.
 */
export const popplerText = (file: string): string | null => {
  try {
    return execFileSync('pdftotext', ['-enc', 'UTF-8', file, '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
};
