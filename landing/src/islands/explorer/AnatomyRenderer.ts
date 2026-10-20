import type { Depth } from './anatomy';

/**
 * 033 (LANDING §15): the seam between the explorer and its drawing. The 2.5D SVG renderer implements it today; an
 * optional three.js renderer can later, loaded only on capable devices after an interaction, with the SVG as fallback.
 * The explorer owns state (depth, active, hover) and the accessible button list; a renderer only draws and reports
 * pointer intent with anchor keys.
 */
export interface AnatomyRendererProps {
  depth: Depth;
  /** Drawn anchors that have specialties (only these react). */
  live: string[];
  active: string | null;
  hover: string | null;
  /** The skin overlay is on (the outline glows as the *Skin* region). */
  skin: boolean;
  onHover: (anchor: string | null) => void;
  onSelect: (anchor: string) => void;
}
