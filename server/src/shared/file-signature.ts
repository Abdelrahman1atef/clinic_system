/**
 * Spec §16 Module 12 (v1.4) rule 1 / rule 13 — the stored `mime_type` and file extension are
 * derived from the file's own bytes, never from the client's file name or declared Content-Type
 * (research R3). Five formats are supported; anything else is refused.
 */

export type DetectedFile = {
  mime: 'image/jpeg' | 'image/png' | 'application/pdf' | 'image/tiff' | 'application/dicom';
  ext: '.jpg' | '.png' | '.pdf' | '.tif' | '.dcm';
};

export const PREVIEWABLE_MIME: string[] = ['image/jpeg', 'image/png', 'application/pdf'];

const startsWith = (buf: Buffer, bytes: number[], offset = 0): boolean => {
  if (buf.length < offset + bytes.length) return false;
  for (let i = 0; i < bytes.length; i += 1) {
    if (buf[offset + i] !== bytes[i]) return false;
  }
  return true;
};

const PDF_SEARCH_WINDOW = 1024;
const DICOM_PREAMBLE = 128;

export function detectFileType(buf: Buffer): DetectedFile | null {
  if (!buf || buf.length === 0) return null;

  // JPEG: FF D8 FF at 0
  if (startsWith(buf, [0xff, 0xd8, 0xff])) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A at 0
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { mime: 'image/png', ext: '.png' };
  }

  // TIFF (classic + BigTIFF), both byte orders, at 0
  if (
    startsWith(buf, [0x49, 0x49, 0x2a, 0x00]) ||
    startsWith(buf, [0x4d, 0x4d, 0x00, 0x2a]) ||
    startsWith(buf, [0x49, 0x49, 0x2b, 0x00]) ||
    startsWith(buf, [0x4d, 0x4d, 0x00, 0x2b])
  ) {
    return { mime: 'image/tiff', ext: '.tif' };
  }

  // DICOM: 'DICM' at byte 128 (Part 10 preamble)
  if (buf.length >= DICOM_PREAMBLE + 4) {
    const marker = buf.subarray(DICOM_PREAMBLE, DICOM_PREAMBLE + 4).toString('ascii');
    if (marker === 'DICM') {
      return { mime: 'application/dicom', ext: '.dcm' };
    }
  }

  // PDF: '%PDF-' within the first 1024 bytes (the tolerance PDF readers apply)
  const window = buf.subarray(0, Math.min(buf.length, PDF_SEARCH_WINDOW));
  if (window.includes('%PDF-')) {
    return { mime: 'application/pdf', ext: '.pdf' };
  }

  return null;
}
