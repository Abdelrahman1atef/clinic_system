import api from './client';

interface Name {
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
}

export interface Contact extends Name {
  id: string;
}

export interface Conversation extends Name {
  id: string;
  peer_id: string;
  unread: number;
}

export interface Message {
  id: string;
  sender_id: string;
  body: string;
  created_at: string;
}

interface MessagePage {
  items: Message[];
  next_cursor: string | null;
}

interface Settings {
  enabled: boolean;
  members: (Contact & { staff_chat_enabled: boolean })[];
}

const base = '/staff-chat';
const conversation = (id: string) => `${base}/conversations/${id}`;

export const settings = async () => (await api.get<Settings>(`${base}/settings`)).data;
export const setClinic = async (enabled: boolean) => (await api.put<{ enabled: boolean }>(`${base}/settings`, { enabled })).data;
export const setMember = async (id: string, enabled: boolean) =>
  (await api.put<{ id: string; enabled: boolean }>(`${base}/members/${id}`, { enabled })).data;
export const contacts = async (signal?: AbortSignal) =>
  (await api.get<{ items: Contact[] }>(`${base}/contacts`, { signal })).data.items;
export const conversations = async (signal?: AbortSignal) => {
  const take = 100;
  const all: Conversation[] = [];
  for (let skip = 0; ; skip += take) {
    const { data: { items } } = await api.get<{ items: Conversation[] }>(`${base}/conversations`, { params: { skip, take }, signal });
    all.push(...items);
    if (items.length < take) return all;
  }
};
export const open = async (member_id: string, signal?: AbortSignal) =>
  (await api.post<{ id: string }>(`${base}/conversations`, { member_id }, { signal })).data;
export const messages = async (id: string, before?: string, signal?: AbortSignal) =>
  (await api.get<MessagePage>(`${conversation(id)}/messages`, { params: { before }, signal })).data;
export const send = async (id: string, body: string, client_id: string) =>
  (await api.post<Message>(`${conversation(id)}/messages`, { body, client_id })).data;
export const STAFF_CHAT_READ_EVENT = 'staff-chat:read';

export const markRead = async (id: string, message_id: string, signal?: AbortSignal) => {
  const { data } = await api.put(`${conversation(id)}/read`, { message_id }, { signal });
  window.dispatchEvent(new Event(STAFF_CHAT_READ_EVENT));
  return data;
};
