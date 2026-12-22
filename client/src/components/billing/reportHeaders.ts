import * as organizationsApi from '../../api/organizations';
import { buildOrganizationHeader, type ReportOrganizationHeader, type ReportPatientHeader } from '../../reports/builders';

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
  try {
    logo = await toDataUrl(await organizationsApi.fetchLogo(org.id));
  } catch {
    logo = null;
  }
  return buildOrganizationHeader(org, logo, taxLabel);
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
 * Prints a PDF built on demand: the blob goes into an invisible frame that calls `print()` once loaded (no new window, so no
 * pop-up blocker); the frame removes itself a minute later. The frame is laid out — zero size, hidden, off-screen — never
 * `display: none`, which some browsers do not load or print.
 */
export const printPdf = async (build: () => Promise<Blob>): Promise<void> => {
  const blob = await build();
  // In the desktop shell there is no iframe to print: Electron does not implement `contentWindow.print()` for a PDF, and the call returns without
  // printing anything. The shell prints the document instead, through the operating system, and the browser keeps the route below unchanged.
  const shell = (window as unknown as { shellMenu?: { print?: (bytes: ArrayBuffer, filename?: string) => Promise<unknown> } }).shellMenu;
  if (shell !== undefined && typeof shell.print === 'function') {
    await shell.print(await blob.arrayBuffer(), 'document.pdf');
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
