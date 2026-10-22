import type { Depth } from './anatomy';

/** 036 (MVP v1.32 G33): which layer of the body is drawn in front — organs by default. */
export type AnatomyLayer = 'skin' | 'skeleton' | 'organs';

/**
 * 033 (LANDING §15): the seam between the explorer and its drawing. The 2.5D SVG renderer implements it today; an
 * optional three.js renderer can later, loaded only on capable devices after an interaction, with the SVG as fallback.
 * The explorer owns state (depth, active, hover, layer) and the accessible button list; a renderer only draws and
 * reports pointer intent with anchor keys.
 */
export interface AnatomyRendererProps {
  depth: Depth;
  /** Drawn anchors that have specialties (only these react). */
  live: string[];
  active: string | null;
  hover: string | null;
  /** The skin overlay is on (the outline glows as the *Skin* region; also on while the *Skin* layer is in front). */
  skin: boolean;
  /** 036: the layer drawn in front at body depth; the others are dimmed. */
  layer: AnatomyLayer;
  onHover: (anchor: string | null) => void;
  onSelect: (anchor: string) => void;
}
