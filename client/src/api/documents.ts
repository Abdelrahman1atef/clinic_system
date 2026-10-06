import api from './client';

export type DocumentCategory = 'xray' | 'lab_report' | 'prescription' | 'consent_form' | 'photo' | 'scan' | 'report' | 'other';

export const DOCUMENT_CATEGORIES: DocumentCategory[] = [
  'xray',
  'lab_report',
  'prescription',
  'consent_form',
  'photo',
  'scan',
  'other',
  'report',
];

export type ArchivedFilter = 'exclude' | 'include' | 'only';

interface NameFields {
  id: string;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
}

export interface DocumentEncounterRef {
  id: string;
  encounter_number: string;
  encounter_date: string;
  status: string;
}

export interface DocumentDto {
  id: string;
  patient_id: string;
  branch_id: string;
  encounter_id: string | null;
  uploaded_by: string;
  file_name: string;
  file_size: number;
  mime_type: string;
  category: DocumentCategory;
  title: string | null;
  description: string | null;
  tooth_numbers: number[];
  is_private: boolean;
  archived_at: string | null;
  archived_by: string | null;
  created_at: string;
  updated_at: string;
  uploader: NameFields;
  archiver: NameFields | null;
  encounter: DocumentEncounterRef | null;
  previewable: boolean;
}

export interface DocumentList {
  items: DocumentDto[];
  total: number;
  skip: number;
  take: number;
}

export interface ListParams {
  category?: DocumentCategory;
  encounter_id?: string;
  tooth?: number;
  archived?: ArchivedFilter;
  skip?: number;
  take?: number;
}

export const list = async (patientId: string, params: ListParams = {}): Promise<DocumentList> => {
  const res = await api.get<DocumentList>(`/patients/${patientId}/documents`, { params });
  return res.data;
};

export const get = async (id: string): Promise<DocumentDto> => {
  const res = await api.get<DocumentDto>(`/documents/${id}`);
  return res.data;
};

export const upload = async (form: FormData, onProgress?: (fraction: number) => void): Promise<DocumentDto> => {
  const res = await api.post<DocumentDto>('/documents/upload', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    onUploadProgress: (evt) => {
      if (onProgress && evt.total) onProgress(evt.loaded / evt.total);
    },
  });
  return res.data;
};

export interface UpdateBody {
  category?: DocumentCategory;
  title?: string | null;
  description?: string | null;
  tooth_numbers?: number[];
  is_private?: boolean;
  encounter_id?: string | null;
}

export const update = async (id: string, body: UpdateBody): Promise<DocumentDto> => {
  const res = await api.put<DocumentDto>(`/documents/${id}`, body);
  return res.data;
};

export const archive = async (id: string): Promise<DocumentDto> => {
  const res = await api.delete<DocumentDto>(`/documents/${id}`);
  return res.data;
};

export const restore = async (id: string): Promise<DocumentDto> => {
  const res = await api.post<DocumentDto>(`/documents/${id}/restore`);
  return res.data;
};

export const fetchFile = async (id: string, opts: { inline?: boolean } = {}): Promise<Blob> => {
  const res = await api.get<Blob>(`/documents/${id}/download`, {
    params: opts.inline ? { inline: true } : undefined,
    responseType: 'blob',
  });
  return res.data;
};

/** 015 R17: live X-ray and photo counts per tooth number, for the dental-chart markers. */
export const toothCounts = async (patientId: string): Promise<Record<string, number>> =>
  (await api.get<{ counts: Record<string, number> }>(`/patients/${patientId}/documents/tooth-counts`)).data.counts;
