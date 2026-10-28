import type { $Enums, Prisma } from '@prisma/client';
import { AppError, forbidden, notFound, validationError, type FieldFailure } from '../../shared/errors';
import { pick } from '../../shared/validation';
import { runAsOrganization } from '../../shared/request-context';
import { worksIn } from '../branch/branch.service';
import * as drugCatalogService from '../drug-catalog/drug-catalog.service';
import type { DrugRow } from '../drug-catalog/drug-catalog.repository';
import * as repo from './prescription-set.repository';
import {
  DIAGNOSIS_CODE_MAX, MAX_DIAGNOSIS_CODES, MAX_PERSONAL_SETS, MAX_SET_ITEMS, NAME_MAX, SEED_CHUNK, SET_ITEM_FIELDS, type SetScope, type SkipReason,
} from './prescription-set.constants';

/**
 * 053 phase 1b (MVP v1.51 §28 RX18): favourite prescription sets. A prescriber keeps personal sets (Prescriptions Write, their own
 * only — another's answers 404, ≤ 50 each); the clinic's sets are kept by Drug Catalog Write. The visit's chips list the caller's
 * usable sets — those whose diagnosis codes match the visit's first, then personal, then clinic-wide. Applying a set (the
 * prescription service, `itemsForDraft`) copies its lines; a deactivated, controlled or missing entry is skipped with a note.
 * Six clinic-wide starter sets are inserted once per dental clinic (`prescription-set.seed.ts`), never overwritten.
 */

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
  /** 028: a support session's id — sets are never written in one (RX22). */
  sid?: string;
}

/** What the caller holds: Prescriptions Write (personal sets) and Drug Catalog Write (the clinic's). */
export interface Grants {
  write: boolean;
  catalog: boolean;
}

/** One stored line (the set's JSON `items`): a catalogue entry by id or by seed key, or a typed drug, and its regimen. */
export interface SetItem {
  drug_catalog_item_id?: string | null;
  drug_seed_key?: string | null;
  generic_name?: string | null;
  generic_name_ar?: string | null;
  form?: $Enums.DrugForm | null;
  strength?: string | null;
  route?: $Enums.DrugRoute | null;
  dose?: number | null;
  dose_unit?: $Enums.DoseUnit | null;
  frequency?: $Enums.DoseFrequency | null;
  duration_days?: number | null;
  prn?: boolean;
  prn_reason?: string | null;
  /** RX14: a child's line is dosed by weight at this mg/kg (else the entry's range decides). */
  mg_per_kg?: number | null;
  instructions_en?: string | null;
  instructions_ar?: string | null;
}

/** A seeded clinic-wide set (`prescription-set.seed.ts`) — lines name their drugs by seed key. */
export interface SetSeed {
  seed_key: string;
  name: string;
  name_ar: string;
  diagnosis_codes: readonly string[];
  position: number;
  items: readonly SetItem[];
}

/** A line of a set that was not put on the draft, and why (RX18). */
export interface SkippedLine {
  position: number;
  generic_name: string;
  reason: SkipReason;
}

const itemsOf = (value: Prisma.JsonValue): SetItem[] => (Array.isArray(value) ? (value as unknown as SetItem[]) : []);

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

const refuseSupportSession = (actor: Actor) => {
  if (actor.sid) throw new AppError(403, 'errors.support_session_read_only');
};

/** The catalogue entries a list of sets names, looked up by id and by seed key in two queries. */
const drugsOf = async (organization_id: string, sets: readonly { items: Prisma.JsonValue }[]) => {
  const items = sets.flatMap((s) => itemsOf(s.items));
  const [byId, byKey] = await Promise.all([
    drugCatalogService.findByIds(organization_id, items.flatMap((i) => (i.drug_catalog_item_id ? [i.drug_catalog_item_id] : []))),
    drugCatalogService.findBySeedKeys(organization_id, items.flatMap((i) => (i.drug_seed_key ? [i.drug_seed_key] : []))),
  ]);
  return (item: SetItem): DrugRow | undefined =>
    item.drug_catalog_item_id ? byId.get(item.drug_catalog_item_id) : item.drug_seed_key ? byKey.get(item.drug_seed_key) : undefined;
};
type DrugOf = Awaited<ReturnType<typeof drugsOf>>;

/** RX18 / RX12: why a named entry cannot go on a prescription now (`null` = it can, or the line is typed). */
const unavailableReason = (item: SetItem, drug: DrugRow | undefined): SkipReason | null => {
  if (!item.drug_catalog_item_id && !item.drug_seed_key) return null;
  if (!drug) return 'missing';
  if (drug.controlled) return 'controlled';
  if (!drug.is_active) return 'inactive';
  return null;
};

/** RX18: a set's code names the visit's diagnosis when the visit's code starts with it (`K04` matches `K04.7`). */
export const matchesCodes = (setCodes: readonly string[], visitCodes: readonly string[]): boolean =>
  setCodes.some((code) => visitCodes.some((visit) => visit.toUpperCase().startsWith(code.toUpperCase())));

/** The response shape of a set — each line with its drug as the catalogue names it now, and why it cannot be used, if so. */
export const toSet = (row: repo.SetRow, drugOf: DrugOf, matches = false) => ({
  id: row.id,
  scope: (row.owner_user_id ? 'personal' : 'clinic') as SetScope,
  owner_user_id: row.owner_user_id,
  name: row.name,
  name_ar: row.name_ar,
  diagnosis_codes: row.diagnosis_codes,
  seed_key: row.seed_key,
  position: row.position,
  is_active: row.is_active,
  /** RX18: the set names one of the visit's diagnosis codes (it comes first). */
  matches,
  items: itemsOf(row.items).map((item, index) => {
    const drug = drugOf(item);
    return {
      ...item,
      position: index + 1,
      drug_catalog_item_id: drug?.id ?? item.drug_catalog_item_id ?? null,
      generic_name: drug?.generic_name ?? item.generic_name ?? item.drug_seed_key ?? '',
      generic_name_ar: drug?.generic_name_ar ?? item.generic_name_ar ?? null,
      strength: drug?.strength ?? item.strength ?? null,
      form: drug?.form ?? item.form ?? null,
      unavailable: unavailableReason(item, drug),
    };
  }),
  created_at: row.created_at,
  updated_at: row.updated_at,
});
export type PrescriptionSetView = ReturnType<typeof toSet>;

// ---- reads --------------------------------------------------------------------------------------------------------------

/**
 * `GET /prescription-sets?encounter_id=` — the caller's usable sets (their own and the clinic's, active): those naming one of the
 * visit's diagnosis codes first, then personal, then clinic-wide (each in its order). A visit that is not the organisation's, or
 * in a branch the member does not work in, just orders nothing first.
 */
export const listForVisit = async (actor: Actor, encounterId: string | undefined) => {
  const [rows, visit] = await Promise.all([
    repo.listUsable(actor.organization_id, actor.id),
    encounterId ? repo.visitCodes(encounterId, actor.organization_id) : Promise.resolve(null),
  ]);
  const codes = visit && worksIn(visit.branch_id) ? visit.codes : [];
  const drugOf = await drugsOf(actor.organization_id, rows);
  const sets = rows.map((row) => toSet(row, drugOf, codes.length > 0 && matchesCodes(row.diagnosis_codes, codes)));
  const rank = (set: PrescriptionSetView) => (set.matches ? 0 : set.scope === 'personal' ? 1 : 2);
  // Array.prototype.sort is stable: each rank keeps the stored order (position, name).
  return sets.sort((a, b) => rank(a) - rank(b));
};

/** `GET /prescription-sets/manage` (Drug Catalog Write) — the clinic-wide sets, switched-off ones too. */
export const manage = async (actor: Actor) => {
  const rows = await repo.listClinicWide(actor.organization_id);
  const drugOf = await drugsOf(actor.organization_id, rows);
  return rows.map((row) => toSet(row, drugOf));
};

// ---- writes -------------------------------------------------------------------------------------------------------------

/**
 * RX18: a set's lines, checked against the clinic's list — 1–10; a catalogue entry by id or seed key must exist and never be
 * controlled (a deactivated one may stay: it is skipped when the set is used); a typed drug needs its name, form, dose, unit and
 * frequency. Field failures answer 400 on `items[i].<field>`.
 */
const cleanItems = async (value: unknown, organization_id: string): Promise<SetItem[]> => {
  const list = (Array.isArray(value) ? value : []) as Record<string, unknown>[];
  if (list.length < 1 || list.length > MAX_SET_ITEMS) {
    throw validationError([{ field: 'items', key: 'prescription_set.items_count', params: { max: MAX_SET_ITEMS } }]);
  }
  const items = list.map((input) => pick(input, SET_ITEM_FIELDS) as unknown as SetItem);
  const drugOf = await drugsOf(organization_id, [{ items: items as unknown as Prisma.JsonValue }]);
  const failures: FieldFailure[] = [];
  const cleaned = items.map((item, index): SetItem => {
    const at = (field: string) => `items[${index}].${field}`;
    const named = !!item.drug_catalog_item_id || !!item.drug_seed_key;
    const drug = drugOf(item);
    if (named && !drug) failures.push({ field: at(item.drug_catalog_item_id ? 'drug_catalog_item_id' : 'drug_seed_key'), key: 'drug_catalog.not_found' });
    if (drug?.controlled) failures.push({ field: at('drug_catalog_item_id'), key: 'prescription.controlled_drug' });
    if (!named) {
      if (!text(item.generic_name)) failures.push({ field: at('generic_name'), key: 'validation.required' });
      if (!item.form) failures.push({ field: at('form'), key: 'validation.required' });
      if (typeof item.dose !== 'number') failures.push({ field: at('dose'), key: 'validation.required' });
      if (!item.dose_unit) failures.push({ field: at('dose_unit'), key: 'validation.required' });
      if (!item.frequency) failures.push({ field: at('frequency'), key: 'validation.required' });
    }
    if (item.prn === true && !text(item.prn_reason)) failures.push({ field: at('prn_reason'), key: 'prescription.prn_reason_required' });
    // A catalogue line is kept by its id (a seeded set keeps its seed key: the clinic's own entries have none).
    const identity = named
      ? item.drug_seed_key && !item.drug_catalog_item_id
        ? { drug_seed_key: item.drug_seed_key }
        : { drug_catalog_item_id: drug?.id ?? item.drug_catalog_item_id ?? null }
      : { generic_name: text(item.generic_name), generic_name_ar: text(item.generic_name_ar), form: item.form ?? null, strength: text(item.strength), route: item.route ?? 'oral' };
    const regimen: SetItem = {};
    if (typeof item.dose === 'number') regimen.dose = item.dose;
    if (item.dose_unit) regimen.dose_unit = item.dose_unit;
    if (item.frequency) regimen.frequency = item.frequency;
    if ('duration_days' in item) regimen.duration_days = item.duration_days ?? null;
    if (item.prn === true) {
      regimen.prn = true;
      regimen.prn_reason = text(item.prn_reason);
    }
    if (typeof item.mg_per_kg === 'number') regimen.mg_per_kg = item.mg_per_kg;
    if ('instructions_en' in item) regimen.instructions_en = text(item.instructions_en);
    if ('instructions_ar' in item) regimen.instructions_ar = text(item.instructions_ar);
    return { ...identity, ...regimen };
  });
  if (failures.length > 0) throw validationError(failures);
  return cleaned;
};

/** The header fields of a body: names (at most 80), ICD-10 codes (≤ 20, upper case, each once), order and state. */
const headerOf = (body: Record<string, unknown>) => {
  const data: Prisma.PrescriptionSetUncheckedUpdateManyInput = {};
  if ('name' in body) data.name = text(body.name)?.slice(0, NAME_MAX) ?? null;
  if ('name_ar' in body) data.name_ar = text(body.name_ar)?.slice(0, NAME_MAX) ?? null;
  if ('diagnosis_codes' in body) {
    const codes = Array.isArray(body.diagnosis_codes) ? body.diagnosis_codes : [];
    data.diagnosis_codes = [...new Set(codes.map((c) => String(c).trim().toUpperCase()).filter((c) => c !== '' && c.length <= DIAGNOSIS_CODE_MAX))].slice(0, MAX_DIAGNOSIS_CODES);
  }
  if (typeof body.position === 'number') data.position = body.position;
  if (typeof body.is_active === 'boolean') data.is_active = body.is_active;
  return data;
};

const nameRequired = () => validationError([{ field: 'name', key: 'prescription_set.name_required' }]);

/**
 * `POST /prescription-sets` `{ scope?, name, name_ar, diagnosis_codes, items }` — a personal set (Prescriptions Write; the default
 * for a prescriber; ≤ 50 each — 422 `prescription_set.personal_limit`) or a clinic-wide one (Drug Catalog Write — else 403).
 */
export const create = async (body: Record<string, unknown>, actor: Actor, grants: Grants) => {
  refuseSupportSession(actor);
  const scope: SetScope = body.scope === 'clinic' || body.scope === 'personal' ? body.scope : grants.write ? 'personal' : 'clinic';
  if (scope === 'clinic' ? !grants.catalog : !grants.write) throw forbidden('errors.forbidden');
  if (scope === 'personal' && (await repo.countPersonal(actor.organization_id, actor.id)) >= MAX_PERSONAL_SETS) {
    throw new AppError(422, 'prescription_set.personal_limit', [{ field: 'scope', key: 'prescription_set.personal_limit', params: { max: MAX_PERSONAL_SETS } }]);
  }
  const header = headerOf(body);
  if (!header.name && !header.name_ar) throw nameRequired();
  const items = await cleanItems(body.items, actor.organization_id);
  const row = await repo.create({
    organization_id: actor.organization_id,
    owner_user_id: scope === 'personal' ? actor.id : null,
    name: (header.name as string | null | undefined) ?? null,
    name_ar: (header.name_ar as string | null | undefined) ?? null,
    diagnosis_codes: (header.diagnosis_codes as string[] | undefined) ?? [],
    position: (header.position as number | undefined) ?? 0,
    is_active: (header.is_active as boolean | undefined) ?? true,
    items: items as unknown as Prisma.InputJsonValue,
    created_by: actor.id,
  });
  return toSet(row, await drugsOf(actor.organization_id, [row]));
};

/**
 * A set the caller may change: their own personal set (another member's answers 404 — never revealed), or a clinic-wide one with
 * Drug Catalog Write (403 otherwise).
 */
const loadForWrite = async (id: string, actor: Actor, grants: Grants) => {
  const row = await repo.findById(id, actor.organization_id);
  if (!row) throw notFound('prescription_set.not_found');
  if (row.owner_user_id !== null) {
    if (row.owner_user_id !== actor.id || !grants.write) throw notFound('prescription_set.not_found');
  } else if (!grants.catalog) {
    throw forbidden('errors.forbidden');
  }
  return row;
};

/** `PUT /prescription-sets/:id` — names, codes, lines, order, on / off. */
export const update = async (id: string, body: Record<string, unknown>, actor: Actor, grants: Grants) => {
  refuseSupportSession(actor);
  const existing = await loadForWrite(id, actor, grants);
  const header = headerOf(body);
  const name = 'name' in header ? header.name : existing.name;
  const nameAr = 'name_ar' in header ? header.name_ar : existing.name_ar;
  if (!name && !nameAr) throw nameRequired();
  const items = 'items' in body ? await cleanItems(body.items, actor.organization_id) : null;
  const updated = await repo.update(id, actor.organization_id, { ...header, ...(items ? { items: items as unknown as Prisma.InputJsonValue } : {}) });
  if (!updated) throw notFound('prescription_set.not_found');
  return toSet(updated, await drugsOf(actor.organization_id, [updated]));
};

/** `DELETE /prescription-sets/:id` — soft delete (a seeded set is never brought back by a later seeding: its key stays). */
export const remove = async (id: string, actor: Actor, grants: Grants) => {
  refuseSupportSession(actor);
  await loadForWrite(id, actor, grants);
  if (!(await repo.softDelete(id, actor.organization_id))) throw notFound('prescription_set.not_found');
  return { id };
};

// ---- applying a set (the prescription service) ------------------------------------------------------------------------

/**
 * RX18: the lines a set puts on a new draft — as the request lines of `POST /encounters/:id/prescriptions` (a catalogue entry by
 * id; its regimen; the entry's defaults for what the set leaves out). The set must be usable by the caller (their own or the
 * clinic's, active — 404 otherwise); a deactivated, controlled or missing entry is skipped with a note.
 */
export const itemsForDraft = async (setId: string, actor: Actor) => {
  const row = await repo.findById(setId, actor.organization_id);
  if (!row || !row.is_active || (row.owner_user_id !== null && row.owner_user_id !== actor.id)) throw notFound('prescription_set.not_found');
  const drugOf = await drugsOf(actor.organization_id, [row]);
  const inputs: Record<string, unknown>[] = [];
  const skipped: SkippedLine[] = [];
  itemsOf(row.items).forEach((item, index) => {
    const drug = drugOf(item);
    const reason = unavailableReason(item, drug);
    if (reason) {
      skipped.push({ position: index + 1, generic_name: drug?.generic_name ?? item.generic_name ?? item.drug_seed_key ?? '', reason });
      return;
    }
    const { drug_seed_key: _seedKey, ...line } = item;
    inputs.push(drug ? { ...line, drug_catalog_item_id: drug.id } : { ...line });
  });
  return { set: { id: row.id, name: row.name, name_ar: row.name_ar }, inputs, skipped };
};

// ---- seeding (RX18) ---------------------------------------------------------------------------------------------------

/**
 * RX18: insert-only seeding of clinic-wide sets — every set whose `seed_key` the organisation lacks is added; existing rows (edited,
 * switched off or deleted) are never touched. Runs as that organisation (row-level security). Returns how many were added.
 */
export const seedEntries = (organization_id: string, seeds: readonly SetSeed[]): Promise<number> =>
  runAsOrganization(organization_id, async () => {
    const have = await repo.existingSeedKeys(organization_id);
    const missing = seeds.filter((s) => !have.has(s.seed_key));
    for (let i = 0; i < missing.length; i += SEED_CHUNK) {
      await repo.createMany(
        missing.slice(i, i + SEED_CHUNK).map((s) => ({
          organization_id,
          owner_user_id: null,
          seed_key: s.seed_key,
          name: s.name,
          name_ar: s.name_ar,
          diagnosis_codes: [...s.diagnosis_codes],
          position: s.position,
          is_active: true,
          items: s.items.map((item) => ({ ...item })) as unknown as Prisma.InputJsonValue,
        })),
      );
    }
    return missing.length;
  });
