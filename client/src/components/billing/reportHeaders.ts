import { buildOrganizationHeader, type ReportOrganizationHeader, type ReportPatientHeader } from '../../reports/builders';
import { PrintFailedError } from '../printing/printFailure';
import { openPreview } from '../printing/previewStore';
import { loadClinicLogo } from '../../reports/clinicLogo';

/**
 * 022 R12: the letterhead of a billing document — the session's organisation (name, tax number) and its logo as a data
 * URL. A missing logo (404) or any failure leaves the logo out; the document never fails on it.
 */
export const loadOrganizationHeader = async (
  org: {
    id: string;
    name: string;
    name_ar: string | null;
    tax_id?: string | null;
    address?: string | null;
    phone?: string | null;
    payment_instructions?: string | null;
  } | null | undefined,
  taxLabel: string
): Promise<ReportOrganizationHeader | null> => {
  if (!org) return null;
  // #535: the same logo watermarks the document, at the opacity its own ink asks for. `loadClinicLogo` is the one place
  // that turns the blob into a data URL and measures its ink, so the print context and this header cannot drift apart.
  const { logo, logo_opacity } = await loadClinicLogo(org.id);
  return buildOrganizationHeader(org, logo, taxLabel, logo_opacity);
};

/** The patient line of a billing document from a reference that carries a display name only (invoice and payment rows). */
export const patientHeaderOf = (p: { id: string; patient_number: string; name: string; name_ar: string | null }): ReportPatientHeader => ({
  id: p.id,
  patient_number: p.patient_number,
  first_name: p.name,
  last_name: '',
  first_name_ar: p.name_ar,
  last_name_ar: p.name_ar ? '' : null,
});

export { PrintFailedError };
export type { PrintFailureReason } from '../printing/printFailure';

/** The desktop shell names itself in the user agent; a browser does not. */
const inDesktopShell = (): boolean => typeof navigator !== 'undefined' && /Electron/i.test(navigator.userAgent);

/** How long a browser frame gets to load the document before the print is called a failure rather than left hanging. */
export const FRAME_LOAD_TIMEOUT_MS = 10_000;

/**
 * The browser route: a hidden 0x0 iframe holding the PDF, printed once it has loaded.
 *
 * #1185: it now answers. A frame that never loads, or one whose window has no `print` (or refuses it), rejects instead of returning as though
 * a dialog had opened - which is what the old fire-and-forget `frame.onload = () => frame.contentWindow?.print()` did when it failed.
 */
const printThroughFrame = (blob: Blob): Promise<void> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const frame = document.createElement('iframe');
    Object.assign(frame.style, { position: 'fixed', top: '-10000px', left: '-10000px', width: '0px', height: '0px', border: '0', visibility: 'hidden' });
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    const remove = () => {
      frame.remove();
      URL.revokeObjectURL(url);
    };
    const timer = window.setTimeout(() => {
      remove();
      reject(new PrintFailedError('frame_unavailable'));
    }, FRAME_LOAD_TIMEOUT_MS);
    frame.onload = () => {
      window.clearTimeout(timer);
      try {
        const view = frame.contentWindow;
        if (view === null || typeof view.print !== 'function') throw new PrintFailedError('frame_unavailable');
        view.print();
        // The frame stays for a minute: a print dialog is drawn from it, and taking the document away under an open dialog prints nothing.
        window.setTimeout(remove, 60_000);
        resolve();
      } catch (error) {
        remove();
        reject(error instanceof PrintFailedError ? error : new PrintFailedError('frame_unavailable'));
      }
    };
    frame.src = url;
    document.body.appendChild(frame);
  });

/**
 * Prints a PDF that has already been built: into the shell's own print when the window carries one, into the browser's print dialog otherwise.
 *
 * #1185: it answers, and it refuses to end in silence. In the shell the window says whether a printer took the document; a shell that cannot
 * print has opened the document for the person instead, and this throws so the call site can say so. A shell whose preload predates the print
 * bridge (#441) has no window to print through at all, and Electron's `contentWindow.print()` prints nothing for a PDF - so the document is
 * shown, which leaves the person something to do, rather than an iframe that quietly does nothing.
 */
export const printBlob = async (blob: Blob, fileName = 'document.pdf'): Promise<void> => {
  const shell = (window as unknown as { shellMenu?: { print?: (bytes: ArrayBuffer, filename?: string) => Promise<{ printed?: boolean } | undefined> } }).shellMenu;
  if (shell !== undefined && typeof shell.print === 'function') {
    const answer = await shell.print(await blob.arrayBuffer(), fileName);
    if (answer?.printed !== true) throw new PrintFailedError('not_printed');
    return;
  }
  if (inDesktopShell()) {
    openPreview({ blob, fileName });
    throw new PrintFailedError('not_printed');
  }
  await printThroughFrame(blob);
};

/**
 * #448: a document's object URL, and the one call that releases it.
 *
 * It lives here rather than in the dialog because this module is where the product already owns a document URL - the print frame's, released after
 * sixty seconds - and because `export-plumbing.architecture.test.ts` allows `revokeObjectURL` only in the files that own a URL deliberately. The
 * caller gets both halves in one object, so a URL cannot be created without the way to release it, and `release` is idempotent so a close and an
 * unmount cannot double-free it.
 */
export const previewUrlOf = (blob: Blob): { url: string; release: () => void } => {
  const url = URL.createObjectURL(blob);
  let released = false;
  return {
    url,
    release: () => {
      if (released) return;
      released = true;
      URL.revokeObjectURL(url);
    },
  };
};

export interface PrintOptions {
  /**
   * #448: show the document before it is printed. Off by default, and deliberately so: the 80 mm collection ticket is printed in a queue at a desk,
   * sometimes for a payment someone else took, and a dialog in front of every one of those changes the job. It is on for the documents a person hands
   * to a patient - the invoice, the report, the medical report, the prescription and the detailed report.
   */
  preview?: boolean;
  /** What the document is called when it reaches a printer or a reader. */
  fileName?: string;
}

/**
 * Builds a PDF and either prints it or shows it first. The blob is built once, so a preview shows exactly the bytes that will be printed and the two
 * cannot drift apart.
 */
export const printPdf = async (build: () => Promise<Blob>, options: PrintOptions = {}): Promise<void> => {
  const blob = await build();
  if (options.preview === true) {
    openPreview({ blob, fileName: options.fileName ?? 'document.pdf' });
    return;
  }
  await printBlob(blob, options.fileName);
};
