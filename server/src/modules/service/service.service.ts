import * as repo from './service.repository';
import { DEFAULT_SERVICES } from './service.seed';

export interface Actor {
  branch_id: string;
}

export const listServices = async (q: { status?: string; q?: string }, actor: Actor) => {
  const items = await repo.findMany({ branch_id: actor.branch_id, status: q.status, q: q.q });
  return {
    items: items.map((s) => ({
      id: s.id,
      name: s.name,
      duration: s.duration,
      price: Number(s.price).toFixed(2),
      status: s.status,
      dental_kind: s.dental_kind ?? null,
    })),
  };
};

/** The default services a branch does not have yet (by name) are added; existing ones are never changed. Returns how
 * many were added. */
export const seedBranchServices = async (branch_id: string): Promise<number> => {
  const have = await repo.findNamesOfBranch(branch_id);
  const missing = DEFAULT_SERVICES.filter((s) => !have.has(s.name));
  if (missing.length > 0) await repo.createMany(missing.map((s) => ({ branch_id, ...s })));
  return missing.length;
};
