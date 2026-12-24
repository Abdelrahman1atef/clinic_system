import * as organizationsApi from '../api/organizations';
import { logoWatermarkOpacity } from './watermark';

/**
 * #535: the clinic's logo as a `data:` URL — react-pdf cannot read an object URL — and the opacity its own ink asks for.
 *
 * One place, because two callers need the same two values for the same reason: the billing documents build their
 * letterhead with it (`components/billing/reportHeaders.ts`), and the print context carries it so that every document
 * whose letterhead comes from the session (`clinicLetterhead`) can draw the watermark without fetching anything itself.
 */
export const toDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/**
 * A missing logo (404) or any failure leaves both out: the document then draws no mark, which is the honest rendering of
 * "there is no logo". A watermark is never a reason for a document to fail.
 */
export const loadClinicLogo = async (
  organizationId: string | null | undefined
): Promise<{ logo: string | null; logo_opacity: number | null }> => {
  if (!organizationId) return { logo: null, logo_opacity: null };
  try {
    const logo = await toDataUrl(await organizationsApi.fetchLogo(organizationId));
    return { logo, logo_opacity: await logoWatermarkOpacity(logo) };
  } catch {
    return { logo: null, logo_opacity: null };
  }
};
