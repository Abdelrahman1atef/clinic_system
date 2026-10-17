import api from './client';

export type AnnouncementSeverity = 'info' | 'warning' | 'critical';
export type AnnouncementRoles = 'everyone' | 'owners_admins';
export type AnnouncementState = 'scheduled' | 'live' | 'ended';

export const SEVERITIES: AnnouncementSeverity[] = ['info', 'warning', 'critical'];

export interface Audience {
  all: boolean;
  plan_ids: string[];
  specialty_ids: string[];
  organization_ids: string[];
}

export interface Announcement {
  id: string;
  title: string;
  title_ar: string;
  body: string;
  body_ar: string;
  severity: AnnouncementSeverity;
  audience: Audience;
  roles: AnnouncementRoles;
  starts_at: string;
  ends_at: string;
  dismissible: boolean;
  ended_at: string | null;
  state: AnnouncementState;
  created_at: string;
}

export type AnnouncementInput = Omit<Announcement, 'id' | 'ended_at' | 'state' | 'created_at'>;

export const list = async (): Promise<Announcement[]> => (await api.get<Announcement[]>('/announcements')).data;

export const create = async (input: AnnouncementInput): Promise<Announcement> => (await api.post<Announcement>('/announcements', input)).data;

export const update = async (id: string, input: Partial<AnnouncementInput>): Promise<Announcement> => (await api.patch<Announcement>(`/announcements/${id}`, input)).data;

export const end = async (id: string): Promise<Announcement> => (await api.post<Announcement>(`/announcements/${id}/end`)).data;
