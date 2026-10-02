import type { Tooth } from '../../api/dental';
import type { ChartLayer } from '../../preferences/store';
import type { LabelMode, ToothSurface } from './teeth';

/** 021 US7 (MVP v1.16 §10 rule 22): the display layers drawn when a renderer is given none — the `chart_layers` default. */
export const DEFAULT_CHART_LAYERS: readonly ChartLayer[] = ['ortho'];

/** 016 (MVP v1.9 §10 *Chart Styles*): the per-user drawing style of the dental chart. Display only. */
export type ChartStyle = 'basic' | 'advanced';
export const CHART_STYLES: readonly ChartStyle[] = ['basic', 'advanced'];

/** 011 US5 (contract odontogram-planned.md) — existing work, planned work, or both. */
export type WorkView = 'existing' | 'planned' | 'both';

/** Extra information a chart passes with a selection: Shift held (`range`), or a top-view surface that was clicked. */
export interface ChartSelectExtra {
  range?: boolean;
  surface?: ToothSurface;
}

/** The contract both chart renderers (Basic `Odontogram`, Advanced `AnatomicalChart`) implement. */
export interface ChartViewProps {
  teeth: Tooth[];
  /** Every selected tooth is drawn as selected (FR-028). */
  selectedToothIds: readonly string[];
  /** `additive` is true when Ctrl/Cmd was held — toggle the tooth instead of replacing the selection. */
  onSelect: (tooth: Tooth, additive: boolean, extra?: ChartSelectExtra) => void;
  labelMode: LabelMode;
  /** 011 US5 — which work layer(s) to draw; default keeps 010 callers/tests unchanged. */
  view?: WorkView;
  /** 011 US5 — draws the planned layer (gated by the caller on `can('treatment_plans','read')`) and its legend entry. */
  showPlanned?: boolean;
  /** 015 R17 (S012-12): tooth number -> live X-rays/photos; a marked tooth gets a documents glyph and a tooltip line. */
  markedTeeth?: ReadonlyMap<number, number>;
  /** 016: no legend and no side labels — the tooth picker. */
  compact?: boolean;
  /** 021 US7: the display layers to draw (`chart_layers` preference): `ortho` = the orthodontic markers. Display only.
   * 021 US8: `pulp` (healthy pulp) and `bone` (bone and gum line) are drawn by the Advanced style only. */
  layers?: readonly ChartLayer[];
  /** 021 US8 (FR-049): Escape on a tooth clears the selection. */
  onClear?: () => void;
}
