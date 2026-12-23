import * as organizationsApi from '../../api/organizations';
import { buildOrganizationHeader, type ReportOrganizationHeader, type ReportPatientHeader } from '../../reports/builders';
import { openPreview } from '../printing/previewStore';
import { logoWatermarkOpacity } from '../../reports/watermark';

/** A blob (the logo) as a `data:` URL — react-pdf cannot read an object URL. */
const toDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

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
  let logo: string | null = null;
  // #535: the same logo watermarks the document, at the opacity its own ink asks for
  let logoOpacity: number | null = null;
  try {
    logo = await toDataUrl(await organizationsApi.fetchLogo(org.id));
    logoOpacity = await logoWatermarkOpacity(logo);
  } catch {
    logo = null;
    logoOpacity = null;
  }
  return buildOrganizationHeader(org, logo, taxLabel, logoOpacity);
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

/**
 * Prints a PDF that has already been built: into the shell's own print when the window carries one, into the browser's print dialog otherwise.
 * The frame below is the browser route and is unchanged - a hidden 0x0 iframe, printed once loaded, removed and revoked after a minute.
 */
export const printBlob = async (blob: Blob, fileName = 'document.pdf'): Promise<void> => {
  // In the desktop shell there is no iframe to print: Electron does not implement `contentWindow.print()` for a PDF, and the call returns without
  // printing anything. The shell prints the document instead, through the operating system, and the browser keeps the route below unchanged.
  const shell = (window as unknown as { shellMenu?: { print?: (bytes: ArrayBuffer, filename?: string) => Promise<unknown> } }).shellMenu;
  if (shell !== undefined && typeof shell.print === 'function') {
    await shell.print(await blob.arrayBuffer(), fileName);
    return;
  }
  const url = URL.createObjectURL(blob);
  const frame = document.createElement('iframe');
  Object.assign(frame.style, { position: 'fixed', top: '-10000px', left: '-10000px', width: '0px', height: '0px', border: '0', visibility: 'hidden' });
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.src = url;
  frame.onload = () => frame.contentWindow?.print();
  document.body.appendChild(frame);
  window.setTimeout(() => {
    frame.remove();
    URL.revokeObjectURL(url);
  }, 60_000);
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
