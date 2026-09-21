import api from './client';
import type { PermissionScope } from './roles';

export interface CatalogueAction {
  id: string | null;
  action: string;
  /** Qualifiers this pair may carry besides `all` (spec §20 notes a/b/c). */
  qualifiers: Exclude<PermissionScope, 'all'>[];
}

export interface CatalogueGroup {
  resource: string;
  actions: CatalogueAction[];
}

export const list = async (): Promise<CatalogueGroup[]> => (await api.get<CatalogueGroup[]>('/permissions')).data;
