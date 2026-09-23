import api from './client';
import type { DentalProcedureKind } from './dental';

export interface Service {
  id: string;
  name: string;
  duration: number;
  price: string;
  status: string;
  dental_kind: DentalProcedureKind | null;
}

export const list = async (q: { status?: string; q?: string } = {}): Promise<{ items: Service[] }> =>
  (await api.get<{ items: Service[] }>('/services', { params: q })).data;
