import { useCallback } from 'react';
import type { LabelMode } from '../components/dental/teeth';
import { setPreference, usePreference } from '../preferences/store';

/**
 * The dental notation the user works in — Universal, FDI or Palmer (010 FR-021/FR-026) — shared by every view
 * that shows or reads a tooth (013 research R8). Since 014 (FR-046) it is a per-user preference: it follows the
 * user to any computer and a change in one view reaches the others at once (research R5).
 */
export const setToothLabelMode = (mode: LabelMode) => setPreference('tooth_label_mode', mode);

export const useToothLabelMode = (): [LabelMode, (mode: LabelMode) => void] => {
  const mode = usePreference('tooth_label_mode');
  const set = useCallback((next: LabelMode) => setToothLabelMode(next), []);
  return [mode, set];
};
