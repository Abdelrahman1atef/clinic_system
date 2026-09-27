import type { AuthUser } from '../../api/auth';
import { isApproverRoles } from '../../hooks/usePermissions';
import { TEETH, toothLabel, type LabelMode } from '../dental/teeth';
import { fetchFile, type DocumentCategory, type DocumentDto } from '../../api/documents';

/** Contract: contracts/ui.md § Permission helpers — client mirror of the server's rules (display only). */

export const TOOTH_CATEGORIES: DocumentCategory[] = ['xray', 'photo'];

export const isPreviewable = (mime: string): boolean =>
  mime === 'image/jpeg' || mime === 'image/png' || mime === 'application/pdf';

export const canSeePrivate = (user: AuthUser | null | undefined): boolean =>
  !!user && (!!user.is_provider || isApproverRoles(user.roles));

export const canArchive = (
  user: AuthUser | null | undefined,
  doc: Pick<DocumentDto, 'uploaded_by'>,
  can: (resource: string, action: string) => boolean
): boolean => {
  if (!user) return false;
  const canEdit = can('documents', 'read') && can('documents', 'upload');
  if (!canEdit) return false;
  return doc.uploaded_by === user.id || isApproverRoles(user.roles);
};

export const formatSize = (bytes: number, locale: string): string => {
  const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${nf.format(bytes / 1024)} KB`;
  return `${nf.format(bytes / (1024 * 1024))} MB`;
};

export const ACCEPT =
  '.jpg,.jpeg,.png,.pdf,.tif,.tiff,.dcm,image/jpeg,image/png,application/pdf,image/tiff,application/dicom';

export const MAX_FILES = 20;
export const MAX_BYTES = 20 * 1024 * 1024;

const ALLOWED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.pdf', '.tif', '.tiff', '.dcm'];

export type PrecheckError = 'too_large' | 'unsupported' | null;

export const precheck = (file: File): PrecheckError => {
  if (file.size > MAX_BYTES) return 'too_large';
  const name = file.name.toLowerCase();
  const hasAllowedExt = ALLOWED_EXTENSIONS.some((ext) => name.endsWith(ext));
  if (!hasAllowedExt) return 'unsupported';
  return null;
};

/** 013 B012-3 / B012-6: tagged teeth in the chart's notation ("16, 26" in FDI for Universal 3 and 14). */
export const formatTeeth = (numbers: readonly number[], mode: LabelMode): string =>
  numbers.map((n) => {
    const info = TEETH.get(n);
    return info ? toothLabel(info, mode) : String(n);
  }).join(', ');

const FILE_TYPES: Record<string, string> = {
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'application/pdf': 'PDF',
  'image/tiff': 'TIFF',
  'application/dicom': 'DICOM',
};

/** 013 B012-3: the file type column — the five types §16 accepts, else the MIME subtype. */
export const fileTypeLabel = (mime: string): string => FILE_TYPES[mime] ?? (mime.split('/')[1] ?? mime).toUpperCase();

/** Saves the stored file under its original name (viewer footer and — since 014 S012-4 — the list row). */
export const downloadDocument = async (doc: Pick<DocumentDto, 'id' | 'file_name'>): Promise<void> => {
  const blob = await fetchFile(doc.id, {});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = doc.file_name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};
