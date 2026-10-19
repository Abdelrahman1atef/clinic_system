import { ANCHORS, SKIN_ANCHOR, WHOLE_ANCHOR, type Anchor, type Depth } from './anatomy';
import { regions as sortedRegions, specialtiesOfRegion, type Region, type Snapshot, type Specialty } from '../../data/site';

/**
 * 033 (MVP v1.28 G29): which registry region sits on which part of the drawing. A region resolves by its `anchor_key`
 * (set by the seed, editable in the console), else by the default for its slug (older snapshots have no anchors);
 * anything that resolves to no drawn anchor stays in the button list only.
 */
export const DEFAULT_ANCHORS: Record<string, string> = {
  'head-and-neck': 'head', brain: 'brain', 'ears-nose-throat': 'ent', mouth: 'mouth', teeth: 'teeth', gums: 'gums', jaw: 'jaw',
  face: 'face', eyes: 'eyes', heart: 'chest', lungs: 'lungs', abdomen: 'abdomen', kidneys: 'kidneys', pelvis: 'pelvis',
  'bones-joints': 'joints', skin: 'skin', 'whole-body': 'whole',
};

/** Anchors of the mouth depth (the dental arch drawing). */
export const ARCH_ANCHORS = ['teeth', 'gums', 'jaw'] as const;

export const anchorOf = (region: Region): string | null => region.anchor_key ?? DEFAULT_ANCHORS[region.slug] ?? null;

export interface PlacedRegion {
  region: Region;
  anchor: string | null;
  depth: Depth | null;
  specialties: Specialty[];
}

const depthOf = (anchor: string | null): Depth | null => {
  if (!anchor) return null;
  if ((ARCH_ANCHORS as readonly string[]).includes(anchor)) return 'mouth';
  if (anchor === SKIN_ANCHOR || anchor === WHOLE_ANCHOR) return 'body';
  return ANCHORS.find((a) => a.key === anchor)?.depth ?? null;
};

/** Every region with its anchor, depth and specialties (regions order). */
export const placeRegions = (snapshot: Snapshot): PlacedRegion[] =>
  sortedRegions(snapshot).map((region) => {
    const anchor = anchorOf(region);
    return { region, anchor, depth: depthOf(anchor), specialties: specialtiesOfRegion(region.slug, snapshot) };
  });

/** The drawn anchors that have at least one region with specialties, at a depth. */
export const liveAnchors = (placed: PlacedRegion[], depth: Depth): Anchor[] =>
  ANCHORS.filter((a) => a.depth === depth && placed.some((p) => p.anchor === a.key && p.specialties.length > 0));

export const regionAt = (placed: PlacedRegion[], anchor: string): PlacedRegion | undefined => placed.find((p) => p.anchor === anchor);
