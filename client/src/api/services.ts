import api from './client';

export interface Service {
  id: string;
  name: string;
  duration: number;
  price: string;
  status: string;
}

export const list = async (q: { status?: string; q?: string } = {}): Promise<{ items: Service[] }> =>
  (await api.get<{ items: Service[] }>('/services', { params: q })).data;
