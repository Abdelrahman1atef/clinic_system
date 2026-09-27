import { describe, it, expect } from 'vitest';
import {
  isPreviewable,
  canSeePrivate,
  canArchive,
  formatSize,
  precheck,
  TOOTH_CATEGORIES,
  MAX_FILES,
  MAX_BYTES,
} from '../../../components/documents/documents';
import type { AuthUser } from '../../../api/auth';

const user = (overrides: Partial<AuthUser> = {}): AuthUser => ({
  id: 'u1',
  email: 'a@b.com',
  first_name: 'A',
  last_name: 'B',
  organization_id: 'org',
  branch_id: 'branch',
  is_provider: false,
  roles: [],
  permissions: [],
  ...overrides,
});

describe('documents helpers', () => {
  it('TOOTH_CATEGORIES matches the server list', () => {
    expect(TOOTH_CATEGORIES).toEqual(['xray', 'photo']);
  });

  it('isPreviewable is true only for JPEG/PNG/PDF', () => {
    expect(isPreviewable('image/jpeg')).toBe(true);
    expect(isPreviewable('image/png')).toBe(true);
    expect(isPreviewable('application/pdf')).toBe(true);
    expect(isPreviewable('image/tiff')).toBe(false);
    expect(isPreviewable('application/dicom')).toBe(false);
  });

  it('canSeePrivate is true for providers and owner/admin', () => {
    expect(canSeePrivate(user({ is_provider: true }))).toBe(true);
    expect(canSeePrivate(user({ roles: ['owner'] }))).toBe(true);
    expect(canSeePrivate(user({ roles: ['admin'] }))).toBe(true);
    expect(canSeePrivate(user({ roles: ['assistant'] }))).toBe(false);
    expect(canSeePrivate(null)).toBe(false);
  });

  it('canArchive requires read+upload and (uploader or owner/admin)', () => {
    const can = (r: string, a: string) => `${r}:${a}` === 'documents:read' || `${r}:${a}` === 'documents:upload';
    expect(canArchive(user({ id: 'u1' }), { uploaded_by: 'u1' }, can)).toBe(true);
    expect(canArchive(user({ id: 'u2' }), { uploaded_by: 'u1' }, can)).toBe(false);
    expect(canArchive(user({ id: 'u2', roles: ['admin'] }), { uploaded_by: 'u1' }, can)).toBe(true);
    const cannotUpload = (r: string, a: string) => `${r}:${a}` === 'documents:read';
    expect(canArchive(user({ id: 'u1' }), { uploaded_by: 'u1' }, cannotUpload)).toBe(false);
  });

  it('formatSize renders KB/MB with locale formatting', () => {
    expect(formatSize(500, 'en')).toBe('500 B');
    expect(formatSize(2048, 'en')).toBe('2 KB');
    expect(formatSize(5 * 1024 * 1024, 'en')).toBe('5 MB');
  });

  it('precheck flags oversize and unsupported extensions', () => {
    const big = new File([new Uint8Array(1)], 'a.jpg', { type: 'image/jpeg' });
    Object.defineProperty(big, 'size', { value: MAX_BYTES + 1 });
    expect(precheck(big)).toBe('too_large');

    const docx = new File(['x'], 'a.docx');
    expect(precheck(docx)).toBe('unsupported');

    const ok = new File(['x'], 'a.jpg');
    expect(precheck(ok)).toBeNull();
  });

  it('MAX_FILES is 20', () => {
    expect(MAX_FILES).toBe(20);
  });
});

describe('formatTeeth / fileTypeLabel (013 B012-3, B012-6)', () => {
  it('formats teeth in the given notation', async () => {
    const { formatTeeth } = await import('../../../components/documents/documents');
    expect(formatTeeth([3, 14], 'universal')).toBe('3, 14');
    expect(formatTeeth([3, 14], 'fdi')).toBe('16, 26');
    expect(formatTeeth([55], 'universal')).toBe('A');
    expect(formatTeeth([], 'fdi')).toBe('');
  });

  it('names the five accepted types and falls back to the subtype', async () => {
    const { fileTypeLabel } = await import('../../../components/documents/documents');
    expect(fileTypeLabel('application/pdf')).toBe('PDF');
    expect(fileTypeLabel('application/dicom')).toBe('DICOM');
    expect(fileTypeLabel('image/tiff')).toBe('TIFF');
    expect(fileTypeLabel('image/webp')).toBe('WEBP');
  });
});
