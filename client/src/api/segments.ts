import api from './client';
import type { SegmentCondition, SegmentFilter } from '../components/segments/filters';

/**
 * 024 contracts/endpoints.md *Segments* (MVP v1.19 §14 *Segmentation Amendment*): the filter preview, the builder's
 * known values, saved segments and their CSV export. Segmentation Read (Owner, Admin) reads, Segmentation Write saves.
 */

export type Filter = SegmentFilter;
export type Condition = SegmentCondition;

/** contracts/endpoints.md `PatientRow`. */
export interface PatientRow {
  id: string;
  patient_number: string;
  name: string;
  name_ar: string | null;
  gender: string | null;
  age: number | null;
  phone: string;
  city: string | null;
  last_visit_date: string | null;
  total_visits: number;
  outstanding_balance: string;
  marketing_opt_in: boolean;
}

/** contracts/endpoints.md `Eligible`: matched patients with marketing consent, and of them those reachable per channel. */
export interface Eligible {
  opted_in: number;
  whatsapp: number;
  sms: number;
  email: number;
}

/** contracts/endpoints.md `Preview`. */
export interface Preview {
  count: number;
  marketing: Eligible;
  sample: PatientRow[];
}

export interface BranchOption {
  id: string;
  name: string;
  name_ar: string | null;
}

/** `GET /segments/options`: the organisation's known values (most frequent first). */
export interface Options {
  cities: string[];
  countries: string[];
  nationalities: string[];
  tags: string[];
  referral_sources: string[];
  genders: string[];
  branches: BranchOption[];
}

export interface PersonRef {
  id: string;
  name: string;
  name_ar: string | null;
}

/** contracts/endpoints.md `Segment`. */
export interface Segment {
  id: string;
  name: string;
  description: string | null;
  filters: Filter;
  patient_count: number;
  counted_at: string | null;
  created_by: PersonRef;
  updated_by: PersonRef | null;
  created_at: string;
  updated_at: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  skip: number;
  take: number;
}

/** `GET /segments/:id`: evaluated now — a page of its patients and the marketing reach. */
export interface SegmentDetail extends Segment {
  patients: Page<PatientRow>;
  marketing: Eligible;
}

export interface SegmentInput {
  name: string;
  description?: string | null;
  filters: Filter;
}

/** Rule 10: count, marketing reach and the first 20 patients — nothing is saved. */
export const preview = async (filters: Filter): Promise<Preview> => (await api.post<Preview>('/segments/preview', { filters })).data;

export const options = async (): Promise<Options> => (await api.get<Options>('/segments/options')).data;

export const list = async (params: { q?: string; skip?: number; take?: number } = {}): Promise<Page<Segment>> =>
  (await api.get<Page<Segment>>('/segments', { params: { ...params, q: params.q?.trim() || undefined } })).data;

export const get = async (id: string, params: { skip?: number; take?: number } = {}): Promise<SegmentDetail> =>
  (await api.get<SegmentDetail>(`/segments/${id}`, { params })).data;

export const create = async (input: SegmentInput): Promise<Segment> => (await api.post<Segment>('/segments', input)).data;

export const update = async (id: string, input: Partial<SegmentInput>): Promise<Segment> => (await api.put<Segment>(`/segments/${id}`, input)).data;

export const remove = async (id: string): Promise<{ id: string; deleted_at: string }> =>
  (await api.delete<{ id: string; deleted_at: string }>(`/segments/${id}`)).data;

export interface ExportedFile {
  blob: Blob;
  /**
   * From the response's `Content-Disposition` (`segment-<slug>-<date>.csv`) when the browser may read it, else the
   * caller's fallback (a cross-origin API exposes no `Content-Disposition` to the page).
   */
  fileName: string;
}

/** The file name a `Content-Disposition` header carries (`filename*=UTF-8''…` first, then `filename="…"`). */
export const fileNameFrom = (disposition: string | undefined, fallback: string): string => {
  if (!disposition) return fallback;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1].trim());
    } catch {
      /* fall through to the plain name */
    }
  }
  const plain = /filename="([^"]+)"/i.exec(disposition);
  return plain ? plain[1] : fallback;
};

/** Rule 11: the segment's patients as a CSV file (Segmentation Read) — optionally only those who agreed to marketing. */
export const exportCsv = async (id: string, body: { marketing_only?: boolean } = {}, fallbackFileName = `segment-${id}.csv`): Promise<ExportedFile> => {
  const res = await api.post<Blob>(`/segments/${id}/export`, body, { responseType: 'blob' });
  const disposition = (res.headers as Record<string, string | undefined> | undefined)?.['content-disposition'];
  return { blob: res.data, fileName: fileNameFrom(disposition, fallbackFileName) };
};
