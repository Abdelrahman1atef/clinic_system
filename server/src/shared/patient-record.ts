import { exportedModels, modelInfo, type ModelName } from './tenant-tables';

/**
 * Audit CLN-11 (PDPL access request): which tables hold ONE patient's record, worked out from the schema itself so a new clinical table is covered the day it is added.
 * Starting from `Patient`, a model belongs to the record when it holds a single-column foreign key to a model already in it (a visit points at its patient, a finding at
 * its visit, an invoice line at its invoice ...), so the walk reaches visits, notes, findings, charts, perio, intake, documents, billing, messages, prescriptions and skin
 * records without a hand-kept list. The tables the whole-clinic export never writes (secrets, the audit log's own rows, operator data) are never part of it.
 */
export interface RecordLink {
  model: ModelName;
  /** The model whose rows' ids select this model's rows. */
  parent: ModelName;
  /** The foreign-key column of `model` that holds the parent's id. */
  column: string;
}

export interface RecordPlan {
  /** Every model of the record, `Patient` first, parents before the children that point at them. */
  models: ModelName[];
  links: RecordLink[];
}

export const recordPlan = (): RecordPlan => {
  const candidates = exportedModels().filter((name) => name !== 'Patient');
  const included: ModelName[] = ['Patient'];
  const links: RecordLink[] = [];
  let grew = true;
  while (grew) {
    grew = false;
    for (const name of candidates) {
      if (included.includes(name)) continue;
      const found = modelInfo(name)
        .fields.filter((f) => f.kind === 'object' && (f.relationFromFields?.length ?? 0) === 1 && included.includes(f.type))
        .map((f) => ({ model: name, parent: f.type, column: (f.relationFromFields as string[])[0] }));
      if (found.length === 0) continue;
      links.push(...found);
      included.push(name);
      grew = true;
    }
  }
  return { models: included, links };
};
