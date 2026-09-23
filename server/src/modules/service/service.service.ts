import * as repo from './service.repository';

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
