import api from './client';

/**
 * 021 research R33 (MVP v1.16 §6 rule 13, §7 rule 12): people's photos are read through the API client because they
 * need the session — `url` is a `photo_url` / `avatar_url` relative to the API base (e.g. `/patients/:id/photo?v=…`).
 */
export const fetchImage = async (url: string): Promise<Blob> => (await api.get<Blob>(url, { responseType: 'blob' })).data;
