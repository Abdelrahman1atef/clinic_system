import { PERMANENT_TEETH, columnOf } from '../dental/teeth';
import type { SideTemplateKey } from '../dental/anatomical/toothSideShapes';
import type { PerioSide, SiteCode } from './metrics';

export type Arch = 'upper' | 'lower';

/** The 16 teeth of an arch (Universal numbers) from the patient's right (screen left) to the patient's left. */
export const ARCH_TEETH: Record<Arch, number[]> = {
  upper: PERMANENT_TEETH.filter((tooth) => tooth.arch === 'upper').sort((a, b) => columnOf(a.fdi) - columnOf(b.fdi)).map((tooth) => tooth.number),
  lower: PERMANENT_TEETH.filter((tooth) => tooth.arch === 'lower').sort((a, b) => columnOf(a.fdi) - columnOf(b.fdi)).map((tooth) => tooth.number),
};

export const BUCCAL_SITES: SiteCode[] = ['mb', 'b', 'db'];
export const LINGUAL_SITES: SiteCode[] = ['ml', 'l', 'dl'];

/** Sites of one tooth left to right on screen: the mesial one faces the midline (the centre of the arch). */
export const screenSites = (column: number, side: PerioSide): SiteCode[] => {
  const [mesial, middle, distal] = side === 'buccal' ? BUCCAL_SITES : LINGUAL_SITES;
  return column < 8 ? [distal, middle, mesial] : [mesial, middle, distal];
};

/**
 * Typical whole-tooth lengths in millimetres per side-art template (crown plus root), rounded from the averages in
 * Wheeler's Dental Anatomy, Physiology and Occlusion (11th ed.), the standard textbook table of tooth dimensions.
 * They only set how tall a drawn tooth is against the millimetre scale; they are never shown to the user.
 */
export const TYPICAL_LENGTH_MM: Record<SideTemplateKey, number> = {
  '11': 23.5, // maxillary central incisor
  '12': 22.0, // maxillary lateral incisor
  '13': 27.0, // canine
  '14': 22.5, // maxillary first premolar
  '15': 21.5, // second premolar (also used for mandibular premolars)
  '16': 20.5, // maxillary first molar
  '17': 20.0, // maxillary second molar (also third molars)
  '31': 21.0, // mandibular incisors
  '46': 21.0, // mandibular molars
};
