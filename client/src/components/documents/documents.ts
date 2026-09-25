import type { AuthUser } from '../../api/auth';
import type { DocumentCategory, DocumentDto } from '../../api/documents';

/** Contract: contracts/ui.md § Permission helpers — client mirror of the server's rules (display only). */

export const TOOTH_CATEGORIES: DocumentCategory[] = ['xray', 'photo'];

export const isPreviewable = (mime: string): boolean =>
  mime === 'image/jpeg' || mime === 'image/png' || mime === 'application/pdf';

const APPROVER_ROLES = ['owner', 'admin'];

export const canSeePrivate = (user: AuthUser | null | undefined): boolean =>
  !!user && (!!user.is_provider || user.roles.some((r) => APPROVER_ROLES.includes(r)));

export const canArchive = (
  user: AuthUser | null | undefined,
  doc: Pick<DocumentDto, 'uploaded_by'>,
  can: (resource: string, action: string) => boolean
): boolean => {
  if (!user) return false;
  const canEdit = can('documents', 'read') && can('documents', 'upload');
  if (!canEdit) return false;
  return doc.uploaded_by === user.id || user.roles.some((r) => APPROVER_ROLES.includes(r));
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
