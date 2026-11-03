import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, History as HistoryIcon, Loader2, SlidersHorizontal, StickyNote } from 'lucide-react';
import type {
  CairoType, CopyLayer, GingivalPhenotype, ImplantPerioStatus, PerioExamDetail, PerioSite, PerioTooth, SaveToothBody, SaveToothResult,
} from '../../api/perio';
import { COPY_LAYERS } from '../../api/perio';
import { isApiError } from '../../api/client';
import { Alert, Button, Checkbox, Chip, Input, Popover, Select, SegmentedControl, Textarea, cn } from '../ui';
import { PERMANENT_TEETH, toothLabel, type LabelMode } from '../dental/teeth';
import { usePreference, setPreference, PERIO_INDEX_SETS, type PerioIndexSet } from '../../preferences/store';
import { ARCH_TEETH, BUCCAL_SITES, LINGUAL_SITES, screenSites, type Arch } from './layout';
import { PerioOrderDialog } from './PerioOrderDialog';
import { DictationControl } from './dictation/DictationControl';
import type { DictationAction } from './dictation/parseUtterance';
import {
  PROBING_ORDER, SITE_CODES, cairoType, furcationEntrances, probingOrder, type CustomProbingStep, type FurcationEntrance, type PerioSide, type SiteCode,
} from './metrics';

/**
 * Spec §10 (v1.12) P4/P5 and 019 research R6: the keyboard-first entry grid. A `role="grid"` of divs (no raw inputs)
 * with roving focus, typed values that advance along the probing path, marks toggled on the last site, and a
 * per-tooth save when the cursor leaves the tooth (never losing typed values).
 * 021 US9 (R18, FR-058-063): the P10 indices (plaque, PI/GI, implant mPI/mBI), the P12 recession set (Cairo type
 * read-only, computed) and a per-tooth note / implant status, every one behind the *Indices* popover (preference
 * `perio_indices`) except the note and implant status cells, which are always shown.
 */

export interface PerioEntryGridProps {
  exam: PerioExamDetail;
  previous?: PerioExamDetail | null;
  readOnly: boolean;
  labelMode: LabelMode;
  onSaveTooth: (toothNumber: number, body: SaveToothBody) => Promise<SaveToothResult>;
  /** 021 US2 (FR-012): opens a tooth's history — a *History* action on each tooth header and the H key on a cell. */
  onToothHistory?: (toothNumber: number) => void;
  /** 021 US10 (FR-067, R21): copies layers from `previous` (the patient's latest completed exam) into this draft. */
  onCopyLayers?: (layers: CopyLayer[]) => Promise<PerioExamDetail>;
  onUndoCopy?: (layers: CopyLayer[]) => Promise<PerioExamDetail>;
}

type SiteRowKind = 'pd' | 'gm' | 'marks' | 'plaque' | 'pi' | 'gi' | 'mpi' | 'mbi';
type ToothRowKind = 'mobility' | 'furcation' | 'note' | 'implant_status' | 'recession_b' | 'recession_l';
type RowKind = SiteRowKind | ToothRowKind;
type Pass = 'pd' | 'gm';
type SaveState = 'saving' | 'saved' | 'error';

interface RowDef {
  id: string;
  arch: Arch;
  kind: RowKind;
  side?: PerioSide;
  /** Gated by the *Indices* popover (`perio_indices`); undefined rows are always shown (core P4/P5, note, status). */
  set?: PerioIndexSet;
}

interface Cell {
  key: string;
  tooth: number;
  site: string;
  x: number;
}

/** `u`/`l` (arch) and `b`/`l` (side) abbreviations match the row ids 019 already shipped — kept stable for tests. */
const PREFIX: Record<Arch, string> = { upper: 'u', lower: 'l' };
const SIDE_LETTER: Record<PerioSide, string> = { buccal: 'b', lingual: 'l' };

const SIDE_ROWS = (arch: Arch, side: PerioSide): RowDef[] => {
  const p = PREFIX[arch];
  const s = SIDE_LETTER[side];
  return [
    { id: `${p}-${s}-pd`, arch, kind: 'pd', side },
    { id: `${p}-${s}-gm`, arch, kind: 'gm', side },
    { id: `${p}-${s}-marks`, arch, kind: 'marks', side },
    { id: `${p}-${s}-plaque`, arch, kind: 'plaque', side, set: 'plaque' },
    { id: `${p}-${s}-pi`, arch, kind: 'pi', side, set: 'pi_gi' },
    { id: `${p}-${s}-gi`, arch, kind: 'gi', side, set: 'pi_gi' },
    { id: `${p}-${s}-mpi`, arch, kind: 'mpi', side, set: 'implant_indices' },
    { id: `${p}-${s}-mbi`, arch, kind: 'mbi', side, set: 'implant_indices' },
  ];
};

const RECESSION_ROWS = (arch: Arch): RowDef[] => {
  const p = PREFIX[arch];
  return [
    { id: `${p}-recession-b`, arch, kind: 'recession_b', set: 'recession' },
    { id: `${p}-recession-l`, arch, kind: 'recession_l', set: 'recession' },
  ];
};

const ROWS: RowDef[] = [
  { id: 'u-mobility', arch: 'upper', kind: 'mobility' },
  { id: 'u-furcation', arch: 'upper', kind: 'furcation' },
  ...SIDE_ROWS('upper', 'buccal'),
  ...SIDE_ROWS('upper', 'lingual'),
  ...RECESSION_ROWS('upper'),
  { id: 'u-note', arch: 'upper', kind: 'note' },
  { id: 'u-implant_status', arch: 'upper', kind: 'implant_status' },
  ...SIDE_ROWS('lower', 'lingual'),
  ...SIDE_ROWS('lower', 'buccal'),
  ...RECESSION_ROWS('lower'),
  { id: 'l-furcation', arch: 'lower', kind: 'furcation' },
  { id: 'l-mobility', arch: 'lower', kind: 'mobility' },
  { id: 'l-note', arch: 'lower', kind: 'note' },
  { id: 'l-implant_status', arch: 'lower', kind: 'implant_status' },
];

/** Exactly one cell per tooth, never gated by `implant` (furcation and mPI/mBI vary; these never do). */
const TOOTH_SINGLE_KINDS = new Set<RowKind>(['mobility', 'note', 'implant_status', 'recession_b', 'recession_l']);
/** Site rows limited to an implant reading's columns (rule P13). */
const IMPLANT_ONLY_KINDS = new Set<RowKind>(['mpi', 'mbi']);

const MAX_DEPTH = 15;
const MAX_GRADE = 3;
const MAX_KTW = 15;
const MIN_MILLER = 1;
const MAX_MILLER = 4;

const IMPLANT_STATUS_CYCLE: readonly (ImplantPerioStatus | null)[] = [null, 'healthy', 'mucositis', 'peri_implantitis', 'treated'];
const PHENOTYPE_OPTIONS: readonly GingivalPhenotype[] = ['thin', 'medium', 'thick'];

const cellKey = (tooth: number, row: RowKind, site: string) => `${tooth}:${row}:${site}`;
const parseKey = (key: string) => {
  const [tooth, row, site] = key.split(':');
  return { tooth: Number(tooth), row: row as RowKind, site };
};

const blankSite = (): PerioSite => ({
  probing_depth: null, gingival_margin: null, bleeding: null, suppuration: false, attachment_level: null,
  plaque: null, plaque_index: null, gingival_index: null, mpi: null, mbi: null, recession: null,
});

const cloneTooth = (tooth: PerioTooth): PerioTooth => ({
  ...tooth,
  furcation: { ...tooth.furcation },
  sites: Object.fromEntries(Object.entries(tooth.sites).map(([code, site]) => [code, { ...site }])),
});

const SITE_FIELDS = ['probing_depth', 'gingival_margin', 'bleeding', 'suppuration', 'plaque', 'plaque_index', 'gingival_index', 'mpi', 'mbi'] as const;
const RECESSION_FIELDS = ['phenotype', 'ktw_b', 'ktw_l', 'miller_b', 'miller_l', 'cej_visible_b', 'cej_visible_l', 'step_b', 'step_l'] as const;

/** What changed in a tooth since the last save, in the shape the API takes (omitted fields stay unchanged). */
const diffTooth = (local: PerioTooth, base: PerioTooth): SaveToothBody | null => {
  const body: SaveToothBody = {};
  if (local.skipped !== base.skipped) body.skipped = local.skipped;
  if (local.mobility !== base.mobility) body.mobility = local.mobility;
  if (local.notes !== base.notes) body.notes = local.notes;
  if (local.implant_status !== base.implant_status) body.implant_status = local.implant_status;
  for (const entrance of ['b', 'l', 'm', 'd'] as FurcationEntrance[]) {
    if (local.furcation[entrance] !== base.furcation[entrance]) (body.furcation ??= {})[entrance] = local.furcation[entrance];
  }
  for (const field of RECESSION_FIELDS) {
    if (local[field] !== base[field]) (body as Record<string, unknown>)[field] = local[field];
  }
  for (const code of [...BUCCAL_SITES, ...LINGUAL_SITES]) {
    const a = local.sites[code] ?? blankSite();
    const b = base.sites[code] ?? blankSite();
    for (const field of SITE_FIELDS) {
      if (a[field] !== b[field]) {
        body.sites ??= {};
        (body.sites[code] ??= {})[field] = a[field] as never;
      }
    }
  }
  return Object.keys(body).length > 0 ? body : null;
};

const digitOf = (e: KeyboardEvent<HTMLElement>): number | null => {
  const match = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
  if (match) return e.shiftKey && e.code.startsWith('Digit') ? null : Number(match[1]);
  if (e.key.length === 1) {
    const point = e.key.charCodeAt(0);
    if (point >= 0x660 && point <= 0x669) return point - 0x660; // Arabic-Indic
    if (point >= 0x6f0 && point <= 0x6f9) return point - 0x6f0; // Extended Arabic-Indic
    if (e.code === '' && point >= 0x30 && point <= 0x39) return point - 0x30;
  }
  return null;
};

const isPlus = (e: KeyboardEvent<HTMLElement>) => e.code === 'NumpadAdd' || (e.code === 'Equal' && e.shiftKey) || e.key === '+';
const isMinus = (e: KeyboardEvent<HTMLElement>) => e.code === 'Minus' || e.code === 'NumpadSubtract' || e.key === '-';

export function PerioEntryGrid({ exam, previous, readOnly, labelMode, onSaveTooth, onToothHistory, onCopyLayers, onUndoCopy }: PerioEntryGridProps) {
  const { t } = useTranslation();
  const shownIndices = usePreference('perio_indices');
  const orderKind = usePreference('perio_probing_order');
  const customOrder = usePreference('perio_probing_custom');
  const entryMode = usePreference('perio_entry_mode');
  const [orderDialogOpen, setOrderDialogOpen] = useState(false);

  // R19 (FR-064): the user's chosen probing order, falling back to the 019 standard when a stored custom order is invalid.
  const order = useMemo(
    () => probingOrder(orderKind, (customOrder ?? undefined) as CustomProbingStep[] | undefined) ?? PROBING_ORDER,
    [orderKind, customOrder]
  );

  const initial = useMemo(() => Object.fromEntries(exam.teeth.map((tooth) => [tooth.tooth_number, cloneTooth(tooth)])) as Record<number, PerioTooth>, [exam.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [teeth, setTeeth] = useState<Record<number, PerioTooth>>(initial);
  const teethRef = useRef(teeth);
  const baselineRef = useRef<Record<number, PerioTooth>>(Object.fromEntries(Object.values(initial).map((tooth) => [tooth.tooth_number, cloneTooth(tooth)])));
  const inflight = useRef(new Set<number>());
  const again = useRef(new Set<number>());
  const onSaveRef = useRef(onSaveTooth);

  const [saveStates, setSaveStates] = useState<Record<number, SaveState>>({});
  const [overwritten, setOverwritten] = useState<number[]>([]);
  const [pass, setPass] = useState<Pass>('pd');
  const passRef = useRef<Pass>('pd');
  const [announce, setAnnounce] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const [focusTick, setFocusTick] = useState(0);
  const prefix = useRef<'plus' | 'minus' | null>(null);
  const lastEntered = useRef<{ tooth: number; site: SiteCode } | null>(null);

  const [indicesOpen, setIndicesOpen] = useState(false);
  const indicesButtonRef = useRef<HTMLSpanElement>(null);
  const [popover, setPopover] = useState<{ type: 'note' | 'recession'; tooth: number; side?: 'b' | 'l' } | null>(null);
  const popoverAnchorRef = useRef<HTMLElement | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  // R20 — row-header fill/paint (FR-066) and highlight switches (FR-069).
  const paintRef = useRef<{ rowId: string; kind: 'marks' | 'plaque'; value: boolean; touched: Set<number> } | null>(null);
  const [highlights, setHighlights] = useState<Set<'plaque' | 'bleeding' | 'five' | 'six'>>(new Set());

  // R21 — copy from the last completed exam.
  const [copyOpen, setCopyOpen] = useState(false);
  const copyButtonRef = useRef<HTMLSpanElement>(null);
  const [copySelection, setCopySelection] = useState<Set<CopyLayer>>(new Set());
  const [copyError, setCopyError] = useState<string | null>(null);
  const [lastCopiedLayers, setLastCopiedLayers] = useState<CopyLayer[] | null>(null);

  const startKey = useMemo(() => {
    const step = order.find((s) => !initial[s.tooth]?.skipped) ?? order[0];
    // FR-065 (pairs): margin before depth at each site.
    return cellKey(step.tooth, entryMode === 'pairs' ? 'gm' : 'pd', step.site);
  }, [initial, order, entryMode]);
  const [cursor, setCursor] = useState(startKey);
  const cursorRef = useRef(cursor);

  const previousDepth = useMemo(() => {
    const map = new Map<string, number>();
    previous?.teeth.forEach((tooth) => {
      Object.entries(tooth.sites).forEach(([code, site]) => {
        if (site?.probing_depth != null) map.set(`${tooth.tooth_number}:${code}`, site.probing_depth);
      });
    });
    return map;
  }, [previous]);

  // ---- layout ---------------------------------------------------------------------------------------------

  const visibleRows = useMemo(() => ROWS.filter((row) => !row.set || shownIndices.includes(row.set)), [shownIndices]);

  const rowCells = useMemo(() => {
    const implants = new Set(exam.teeth.filter((tooth) => tooth.implant).map((tooth) => tooth.tooth_number));
    return visibleRows.map((row) => {
      const cells: Cell[] = [];
      ARCH_TEETH[row.arch].forEach((tooth, column) => {
        if (row.kind === 'furcation') {
          const entrances = implants.has(tooth) ? [] : furcationEntrances(tooth);
          entrances.forEach((entrance, i) =>
            cells.push({ key: cellKey(tooth, 'furcation', entrance), tooth, site: entrance, x: column * 3 + i + (3 - entrances.length) / 2 }));
        } else if (TOOTH_SINGLE_KINDS.has(row.kind)) {
          cells.push({ key: cellKey(tooth, row.kind, '-'), tooth, site: '-', x: column * 3 + 1 });
        } else if (IMPLANT_ONLY_KINDS.has(row.kind)) {
          if (implants.has(tooth)) screenSites(column, row.side as PerioSide).forEach((site, i) => cells.push({ key: cellKey(tooth, row.kind, site), tooth, site, x: column * 3 + i }));
        } else {
          screenSites(column, row.side as PerioSide).forEach((site, i) => cells.push({ key: cellKey(tooth, row.kind, site), tooth, site, x: column * 3 + i }));
        }
      });
      return cells;
    });
  }, [exam.teeth, visibleRows]);

  const locate = useCallback(
    (key: string) => {
      for (let r = 0; r < rowCells.length; r += 1) {
        const idx = rowCells[r].findIndex((cell) => cell.key === key);
        if (idx >= 0) return { r, idx };
      }
      return null;
    },
    [rowCells]
  );

  // ---- saving ---------------------------------------------------------------------------------------------

  const setSave = (tooth: number, state: SaveState | undefined) =>
    setSaveStates((prev) => {
      const next = { ...prev };
      if (state) next[tooth] = state;
      else delete next[tooth];
      return next;
    });

  const saveTooth = useCallback(async (tooth: number): Promise<void> => {
    const local = teethRef.current[tooth];
    const base = baselineRef.current[tooth];
    if (!local || !base) return;
    const body = diffTooth(local, base);
    if (!body) return;
    if (inflight.current.has(tooth)) {
      again.current.add(tooth);
      return;
    }
    inflight.current.add(tooth);
    setSave(tooth, 'saving');
    const snapshot = cloneTooth(local);
    try {
      const result = await onSaveRef.current(tooth, { ...body, expected_updated_at: base.updated_at });
      baselineRef.current[tooth] = { ...snapshot, updated_at: result.tooth.updated_at };
      const current = teethRef.current[tooth];
      if (current) {
        current.updated_at = result.tooth.updated_at;
        setSave(tooth, diffTooth(current, baselineRef.current[tooth]) ? undefined : 'saved');
      }
      if (result.overwritten) setOverwritten((prev) => (prev.includes(tooth) ? prev : [...prev, tooth]));
    } catch {
      setSave(tooth, 'error');
    } finally {
      inflight.current.delete(tooth);
      if (again.current.delete(tooth)) void saveTooth(tooth);
    }
  }, []);

  const flushAll = useCallback(() => {
    Object.keys(teethRef.current).forEach((n) => {
      const tooth = Number(n);
      const local = teethRef.current[tooth];
      const base = baselineRef.current[tooth];
      if (local && base && diffTooth(local, base)) void saveTooth(tooth);
    });
  }, [saveTooth]);

  const flushRef = useRef(flushAll);
  const endPaintRef = useRef<() => void>(() => {});
  useEffect(() => {
    onSaveRef.current = onSaveTooth;
    flushRef.current = flushAll;
  });

  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flushRef.current();
    };
    const onPointerUp = () => endPaintRef.current();
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pointerup', onPointerUp);
      flushRef.current();
    };
  }, []);

  // ---- editing --------------------------------------------------------------------------------------------

  const edit = (tooth: number, mutate: (draft: PerioTooth) => void) => {
    const draft = cloneTooth(teethRef.current[tooth]);
    mutate(draft);
    const next = { ...teethRef.current, [tooth]: draft };
    teethRef.current = next;
    setTeeth(next);
    setSaveStates((prev) => {
      if (!prev[tooth] || prev[tooth] === 'saving') return prev;
      const copy = { ...prev };
      delete copy[tooth];
      return copy;
    });
  };

  const siteOf = (draft: PerioTooth, code: SiteCode) => (draft.sites[code] ??= blankSite());

  const setValue = (tooth: number, row: RowKind, site: string, value: number | null) =>
    edit(tooth, (draft) => {
      if (row === 'pd') siteOf(draft, site as SiteCode).probing_depth = value;
      else if (row === 'gm') siteOf(draft, site as SiteCode).gingival_margin = value;
      else if (row === 'pi') siteOf(draft, site as SiteCode).plaque_index = value;
      else if (row === 'gi') siteOf(draft, site as SiteCode).gingival_index = value;
      else if (row === 'mpi') siteOf(draft, site as SiteCode).mpi = value;
      else if (row === 'mbi') siteOf(draft, site as SiteCode).mbi = value;
      else if (row === 'mobility') draft.mobility = value;
      else if (row === 'furcation') draft.furcation[site as FurcationEntrance] = value;
    });

  const toggleMark = (tooth: number, site: SiteCode, mark: 'bleeding' | 'suppuration') => {
    if (teethRef.current[tooth]?.skipped) return;
    edit(tooth, (draft) => {
      const entry = siteOf(draft, site);
      // Audit CLN-05 (D12): bleeding is not recorded until entered - a click records it, the next records "none", the next records it again.
      if (mark === 'bleeding') entry.bleeding = entry.bleeding !== true;
      else entry.suppuration = !entry.suppuration;
    });
  };

  /** Audit CLN-05 (D12): the probed sites with no bleeding entered are recorded as "no bleeding" in one step (the examiner looked and saw none). */
  const recordNoBleedingElsewhere = () => {
    const touched: number[] = [];
    for (const tooth of Object.values(teethRef.current)) {
      if (tooth.skipped) continue;
      const open = SITE_CODES.filter((code) => tooth.sites[code]?.probing_depth != null && tooth.sites[code]?.bleeding == null);
      if (open.length === 0) continue;
      edit(tooth.tooth_number, (draft) => {
        for (const code of open) siteOf(draft, code).bleeding = false;
      });
      touched.push(tooth.tooth_number);
    }
    touched.forEach((tooth) => void saveTooth(tooth)); // like the other bulk actions: saved at once, not on the next blur
  };
  const unrecordedBleedingSites = Object.values(teeth).reduce(
    (sum, tooth) => sum + (tooth.skipped ? 0 : SITE_CODES.filter((code) => tooth.sites[code]?.probing_depth != null && tooth.sites[code]?.bleeding == null).length),
    0
  );

  const setBleeding = (tooth: number, site: SiteCode, value: boolean) => {
    if (teethRef.current[tooth]?.skipped) return;
    edit(tooth, (draft) => void (siteOf(draft, site).bleeding = value));
  };

  const togglePlaque = (tooth: number, site: SiteCode) => {
    if (teethRef.current[tooth]?.skipped) return;
    edit(tooth, (draft) => {
      const entry = siteOf(draft, site);
      entry.plaque = !(entry.plaque ?? false);
    });
  };

  const setPlaque = (tooth: number, site: SiteCode, value: boolean) => {
    if (teethRef.current[tooth]?.skipped) return;
    edit(tooth, (draft) => void (siteOf(draft, site).plaque = value));
  };

  const toggleSkip = (tooth: number) => edit(tooth, (draft) => void (draft.skipped = !draft.skipped));

  /** FR-066 — fills (or, with `clear`, clears) every cell of one row for the tooth's side; each touched tooth is saved. */
  const fillRow = (rowIndex: number, clear: boolean) => {
    if (readOnly) return;
    const row = visibleRows[rowIndex];
    const cells = rowCells[rowIndex];
    const touched = new Set<number>();
    cells.forEach((cell) => {
      if (teethRef.current[cell.tooth]?.skipped) return;
      if (row.kind === 'marks') setBleeding(cell.tooth, cell.site as SiteCode, !clear);
      else if (row.kind === 'plaque') setPlaque(cell.tooth, cell.site as SiteCode, !clear);
      else return;
      touched.add(cell.tooth);
    });
    touched.forEach((tooth) => void saveTooth(tooth));
    setAnnounce(t(clear ? 'perio.grid.row_cleared' : 'perio.grid.row_filled', { row: rowLabel(row) }));
  };

  /**
   * Arms a potential drag-paint: the value to paint is fixed now (so every dragged-over cell gets the same
   * result), but it is only ever applied starting with the *next* cell — the first cell's own click handler
   * (`onCellClick`) still does the ordinary single-cell toggle, so a plain click behaves exactly as before.
   */
  const beginPaint = (rowIndex: number, tooth: number, site: SiteCode, shiftKey: boolean) => {
    if (readOnly || teethRef.current[tooth]?.skipped) return;
    const row = visibleRows[rowIndex];
    if (row.kind !== 'marks' && row.kind !== 'plaque') return;
    const current = row.kind === 'marks' ? teethRef.current[tooth]?.sites[site]?.bleeding === true : !!teethRef.current[tooth]?.sites[site]?.plaque;
    const value = shiftKey ? false : !current;
    paintRef.current = { rowId: row.id, kind: row.kind, value, touched: new Set() };
  };

  const continuePaint = (rowIndex: number, tooth: number, site: SiteCode) => {
    const paint = paintRef.current;
    if (!paint) return;
    const row = visibleRows[rowIndex];
    if (row.id !== paint.rowId || teethRef.current[tooth]?.skipped) return;
    paint.touched.add(tooth);
    if (paint.kind === 'marks') setBleeding(tooth, site, paint.value);
    else setPlaque(tooth, site, paint.value);
  };

  const endPaint = () => {
    const paint = paintRef.current;
    if (!paint) return;
    paintRef.current = null;
    paint.touched.forEach((tooth) => void saveTooth(tooth));
  };
  useEffect(() => {
    endPaintRef.current = endPaint;
  });

  const toggleHighlight = (key: 'plaque' | 'bleeding' | 'five' | 'six') =>
    setHighlights((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  // ---- voice dictation (FR-070, R24) -----------------------------------------------------------------------

  const applyDictationAction = (action: DictationAction) => {
    if (readOnly) return;
    const { tooth, row, site } = parseKey(cursorRef.current);
    if (action.type === 'tooth') {
      if (!teethRef.current[action.tooth]) return;
      go(cellKey(action.tooth, 'pd', BUCCAL_SITES[0]));
      return;
    }
    if (action.type === 'command') {
      if (action.command === 'stop') return; // the control itself stops listening
      if (action.command === 'skip') {
        toggleSkip(tooth);
        void saveTooth(tooth);
        return;
      }
      if (action.command === 'next_tooth') {
        const idx = order.findIndex((s) => s.tooth === tooth);
        for (let i = idx + 1; i < order.length; i += 1) {
          if (order[i].tooth !== tooth && !teethRef.current[order[i].tooth]?.skipped) {
            go(cellKey(order[i].tooth, 'pd', order[i].site));
            return;
          }
        }
        return;
      }
      if (action.command === 'undo') return; // no dictation undo stack yet
      if (teethRef.current[tooth]?.skipped) return;
      if (action.command === 'bleeding') toggleMark(tooth, site as SiteCode, 'bleeding');
      else if (action.command === 'pus') toggleMark(tooth, site as SiteCode, 'suppuration');
      else if (action.command === 'plaque') togglePlaque(tooth, site as SiteCode);
      return;
    }
    if (action.type === 'out_of_range') return;
    if (teethRef.current[tooth]?.skipped) return;
    if (row !== 'pd' && row !== 'gm' && row !== 'marks') return;
    const kind: Pass = row === 'marks' ? passRef.current : row;
    const value = action.negative ? -action.value : action.value;
    setValue(tooth, kind, site, value);
    const next = nextStepKey(tooth, site, kind);
    if (next) go(next);
  };

  // ---- copy from the last completed exam (R21) -------------------------------------------------------------

  /** Mirrors the server's `layerIsEmpty`: a layer already holding a value anywhere is not offered for copy. */
  const layerHasValue = (layer: CopyLayer): boolean =>
    Object.values(teeth).some((tooth) => {
      if (layer === 'skipped') return tooth.skipped || tooth.implant;
      if (layer === 'mobility') return tooth.mobility != null;
      if (layer === 'furcation') return (['b', 'l', 'm', 'd'] as const).some((e) => tooth.furcation[e] != null);
      const field = layer === 'pd' ? 'probing_depth' : layer === 'gm' ? 'gingival_margin' : layer;
      return Object.values(tooth.sites).some((site) => (field === 'bleeding' ? site[field] != null : site[field as 'probing_depth' | 'gingival_margin' | 'plaque'] != null));
    });

  const applyServerExam = (result: PerioExamDetail) => {
    const next = Object.fromEntries(result.teeth.map((tooth) => [tooth.tooth_number, cloneTooth(tooth)]));
    teethRef.current = next;
    setTeeth(next);
    baselineRef.current = Object.fromEntries(result.teeth.map((tooth) => [tooth.tooth_number, cloneTooth(tooth)]));
  };

  const toggleCopySelection = (layer: CopyLayer) =>
    setCopySelection((prev) => {
      const next = new Set(prev);
      if (next.has(layer)) next.delete(layer);
      else next.add(layer);
      return next;
    });

  const applyCopy = async () => {
    if (!onCopyLayers || copySelection.size === 0) return;
    setCopyError(null);
    const layers = Array.from(copySelection);
    try {
      const result = await onCopyLayers(layers);
      applyServerExam(result);
      setLastCopiedLayers(layers);
      setCopySelection(new Set());
      setCopyOpen(false);
    } catch (err) {
      setCopyError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  };

  const undoLastCopy = async () => {
    if (!onUndoCopy || !lastCopiedLayers) return;
    try {
      const result = await onUndoCopy(lastCopiedLayers);
      applyServerExam(result);
      setLastCopiedLayers(null);
    } catch {
      // the layers simply stay marked copied; the examiner can retry from the Copy menu
    }
  };

  const cycleImplantStatus = (tooth: number) => {
    if (!teethRef.current[tooth]?.implant) return;
    edit(tooth, (draft) => {
      const idx = IMPLANT_STATUS_CYCLE.indexOf(draft.implant_status);
      draft.implant_status = IMPLANT_STATUS_CYCLE[(idx + 1) % IMPLANT_STATUS_CYCLE.length];
    });
    void saveTooth(tooth);
  };

  // ---- note and recession popovers (per tooth, not keyboard-digit entered) --------------------------------

  const anchorElFor = (key: string) => rootRef.current?.querySelector<HTMLElement>(`[data-cell="${key}"]`) ?? null;

  const openNotePopover = (tooth: number, anchor: HTMLElement | null) => {
    if (readOnly) return;
    popoverAnchorRef.current = anchor;
    setNoteDraft(teethRef.current[tooth]?.notes ?? '');
    setPopover({ type: 'note', tooth });
  };

  const saveNote = () => {
    if (!popover) return;
    const { tooth } = popover;
    edit(tooth, (draft) => void (draft.notes = noteDraft.trim() === '' ? null : noteDraft));
    setPopover(null);
    void saveTooth(tooth);
  };

  const openRecessionPopover = (tooth: number, side: 'b' | 'l', anchor: HTMLElement | null) => {
    if (readOnly) return;
    popoverAnchorRef.current = anchor;
    setPopover({ type: 'recession', tooth, side });
  };

  const closeRecessionPopover = () => {
    const tooth = popover?.tooth;
    setPopover(null);
    if (tooth != null) void saveTooth(tooth);
  };

  // ---- navigation -----------------------------------------------------------------------------------------

  const go = (key: string, focus = true) => {
    const from = parseKey(cursorRef.current);
    const to = parseKey(key);
    prefix.current = null;
    if (to.tooth !== from.tooth) {
      void saveTooth(from.tooth);
      Object.entries(saveStates).forEach(([n, state]) => {
        if (state === 'error' && Number(n) !== from.tooth) void saveTooth(Number(n));
      });
    }
    cursorRef.current = key;
    setCursor(key);
    if (focus) setFocusTick((n) => n + 1);
  };

  useEffect(() => {
    if (focusTick === 0) return;
    rootRef.current?.querySelector<HTMLElement>(`[data-cell="${cursorRef.current}"]`)?.focus();
  }, [focusTick]);

  /** Next unskipped step in the chosen order (R19), landing on `kind`'s row. */
  const nextStepInOrder = (tooth: number, site: string, kind: Pass): string | null => {
    const index = order.findIndex((s) => s.tooth === tooth && s.site === site);
    for (let i = index + 1; i < order.length; i += 1) {
      const step = order[i];
      if (!teethRef.current[step.tooth]?.skipped) return cellKey(step.tooth, kind, step.site);
    }
    return null;
  };

  /**
   * FR-065 — `passes` (default) advances within the same kind along the whole order (all depths, then all
   * margins). `pairs` stays on the same site to pair GM with PD, then moves to the next site starting with GM.
   */
  const nextStepKey = (tooth: number, site: string, kind: Pass): string | null => {
    if (entryMode === 'pairs') {
      if (kind === 'gm') return cellKey(tooth, 'pd', site);
      return nextStepInOrder(tooth, site, 'gm');
    }
    return nextStepInOrder(tooth, site, kind);
  };

  const siteName = (site: string) => t(`perio.site.${site}`);
  const label = (tooth: number) => toothLabel(PERMANENT_TEETH[tooth - 1], labelMode);

  const enterDigit = (digit: number) => {
    const { tooth, row, site } = parseKey(cursorRef.current);
    if (teethRef.current[tooth]?.skipped) return;
    if (row === 'plaque' || row === 'note' || row === 'implant_status' || row === 'recession_b' || row === 'recession_l') return;
    const kind: RowKind = row === 'marks' ? passRef.current : row;
    const marker = prefix.current;
    prefix.current = null;
    let value: number | null = digit;
    if (kind === 'pd') {
      if (marker === 'plus') value = digit <= MAX_DEPTH - 10 ? 10 + digit : null;
    } else if (kind === 'gm') {
      if (marker === 'minus') value = -digit;
      else if (marker === 'plus') value = digit === 0 ? 10 : null;
      if (value != null && value < -5) value = null;
    } else if (digit > MAX_GRADE) value = null;
    if (value == null) return;

    setValue(tooth, kind, site, value);
    if (kind === 'pd' || kind === 'gm') {
      lastEntered.current = { tooth, site: site as SiteCode };
      const next = nextStepKey(tooth, site, kind);
      if (next) {
        const target = parseKey(next);
        setAnnounce(t('perio.grid.announce', { value, tooth: label(target.tooth), site: siteName(target.site) }));
        go(next);
      } else if (row === 'marks') go(cellKey(tooth, kind, site));
    } else {
      // Mobility, furcation and the index rows move along their row.
      const spot = locate(cursorRef.current);
      const cells = spot ? rowCells[spot.r] : [];
      const next = spot ? cells.slice(spot.idx + 1).find((cell) => !teethRef.current[cell.tooth]?.skipped) : undefined;
      setAnnounce(String(value));
      if (next) go(next.key);
    }
  };

  const clearCell = () => {
    const { tooth, row, site } = parseKey(cursorRef.current);
    if (teethRef.current[tooth]?.skipped) return;
    if (row === 'marks') {
      edit(tooth, (draft) => {
        const entry = siteOf(draft, site as SiteCode);
        entry.bleeding = null; // cleared = not recorded
        entry.suppuration = false;
      });
    } else if (row === 'plaque') {
      edit(tooth, (draft) => void (siteOf(draft, site as SiteCode).plaque = null));
    } else if (row === 'implant_status') {
      edit(tooth, (draft) => void (draft.implant_status = null));
      void saveTooth(tooth);
    } else if (row === 'note') {
      edit(tooth, (draft) => void (draft.notes = null));
      void saveTooth(tooth);
    } else if (row !== 'recession_b' && row !== 'recession_l') setValue(tooth, row, site, null);
  };

  const move = (dr: number, dc: number, edge?: 'home' | 'end') => {
    const spot = locate(cursorRef.current);
    if (!spot) return;
    if (edge) {
      const cells = rowCells[spot.r];
      go((edge === 'home' ? cells[0] : cells[cells.length - 1]).key);
      return;
    }
    if (dc !== 0) {
      const cells = rowCells[spot.r];
      const next = cells[spot.idx + dc];
      if (next) go(next.key);
      return;
    }
    const targetRow = rowCells[spot.r + dr];
    if (!targetRow?.length) return;
    const x = rowCells[spot.r][spot.idx].x;
    const nearest = targetRow.reduce((best, cell) => (Math.abs(cell.x - x) < Math.abs(best.x - x) ? cell : best), targetRow[0]);
    go(nearest.key);
  };

  const switchPass = (next: Pass) => {
    passRef.current = next;
    setPass(next);
    const { tooth, row, site } = parseKey(cursorRef.current);
    if (row === 'pd' || row === 'gm') go(cellKey(tooth, next, site), !!rootRef.current?.contains(document.activeElement));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const navigation: Record<string, () => void> = {
      ArrowLeft: () => move(0, -1),
      ArrowRight: () => move(0, 1),
      ArrowUp: () => move(-1, 0),
      ArrowDown: () => move(1, 0),
      Home: () => move(0, 0, 'home'),
      End: () => move(0, 0, 'end'),
    };
    if (navigation[e.code]) {
      e.preventDefault();
      navigation[e.code]();
      return;
    }
    // 021 US2: H opens the history of the tooth under the cursor — a read, so also in a read-only exam.
    if (e.code === 'KeyH' && onToothHistory) {
      e.preventDefault();
      onToothHistory(parseKey(cursorRef.current).tooth);
      return;
    }
    if (readOnly) return;

    const { tooth, row, site } = parseKey(cursorRef.current);
    const digit = digitOf(e);
    if (digit != null) {
      e.preventDefault();
      enterDigit(digit);
      return;
    }
    if (isPlus(e)) {
      e.preventDefault();
      prefix.current = 'plus';
      return;
    }
    if (isMinus(e)) {
      e.preventDefault();
      prefix.current = 'minus';
      return;
    }
    prefix.current = null;

    switch (e.code) {
      case 'KeyB':
      case 'KeyS': {
        e.preventDefault();
        const mark = e.code === 'KeyB' ? 'bleeding' : 'suppuration';
        const target =
          row === 'marks' ? { tooth, site: site as SiteCode } : (lastEntered.current ?? (row === 'pd' || row === 'gm' ? { tooth, site: site as SiteCode } : null));
        if (target) toggleMark(target.tooth, target.site, mark);
        break;
      }
      case 'KeyG':
        e.preventDefault();
        switchPass(passRef.current === 'pd' ? 'gm' : 'pd');
        break;
      case 'KeyX':
        e.preventDefault();
        toggleSkip(tooth);
        break;
      case 'Delete':
      case 'Backspace':
        e.preventDefault();
        clearCell();
        break;
      case 'Space':
      case 'Enter':
        e.preventDefault();
        if (row === 'marks') toggleMark(tooth, site as SiteCode, 'bleeding');
        else if (row === 'plaque') togglePlaque(tooth, site as SiteCode);
        else if (row === 'note') openNotePopover(tooth, anchorElFor(cursorRef.current));
        else if (row === 'implant_status') cycleImplantStatus(tooth);
        else if (row === 'recession_b') openRecessionPopover(tooth, 'b', anchorElFor(cursorRef.current));
        else if (row === 'recession_l') openRecessionPopover(tooth, 'l', anchorElFor(cursorRef.current));
        break;
      default:
    }
  };

  const onFocus = (e: React.FocusEvent<HTMLDivElement>) => {
    const key = (e.target as HTMLElement).closest<HTMLElement>('[data-cell]')?.dataset.cell;
    if (key && key !== cursorRef.current) go(key, false);
  };

  const onBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) flushAll();
  };

  const onCellClick = (e: MouseEvent<HTMLDivElement>) => {
    if (readOnly) return;
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-cell]');
    if (!target) return;
    const row = target.dataset.row as RowKind;
    const tooth = Number(target.dataset.tooth);
    const site = target.dataset.site as SiteCode;
    if (row === 'marks') toggleMark(tooth, site, e.shiftKey ? 'suppuration' : 'bleeding');
    else if (row === 'plaque') togglePlaque(tooth, site);
    else if (row === 'note') openNotePopover(tooth, target);
    else if (row === 'implant_status') cycleImplantStatus(tooth);
    else if (row === 'recession_b') openRecessionPopover(tooth, 'b', target);
    else if (row === 'recession_l') openRecessionPopover(tooth, 'l', target);
  };

  // ---- rendering ------------------------------------------------------------------------------------------

  const template = { display: 'grid', gridTemplateColumns: '9rem repeat(48, minmax(22px, 1fr))' } as const;

  const valueText = (tooth: PerioTooth, row: RowKind, site: string): string => {
    if (row === 'pd') return tooth.sites[site as SiteCode]?.probing_depth?.toString() ?? '';
    if (row === 'gm') return tooth.sites[site as SiteCode]?.gingival_margin?.toString() ?? '';
    if (row === 'pi') return tooth.sites[site as SiteCode]?.plaque_index?.toString() ?? '';
    if (row === 'gi') return tooth.sites[site as SiteCode]?.gingival_index?.toString() ?? '';
    if (row === 'mpi') return tooth.sites[site as SiteCode]?.mpi?.toString() ?? '';
    if (row === 'mbi') return tooth.sites[site as SiteCode]?.mbi?.toString() ?? '';
    if (row === 'mobility') return tooth.mobility?.toString() ?? '';
    if (row === 'furcation') return tooth.furcation[site as FurcationEntrance]?.toString() ?? '';
    if (row === 'implant_status') return tooth.implant ? (tooth.implant_status ? t(`perio.implant_status.${tooth.implant_status}`) : '') : '—';
    if (row === 'recession_b') return cairoType(tooth, 'buccal') ?? '';
    if (row === 'recession_l') return cairoType(tooth, 'lingual') ?? '';
    const entry = tooth.sites[site as SiteCode];
    return [entry?.bleeding ? t('perio.legend.bop') : '', entry?.suppuration ? t('perio.legend.sup') : ''].filter(Boolean).join(', ');
  };

  const rowLabel = (row: RowDef) => {
    if (row.kind === 'mobility' || row.kind === 'furcation' || row.kind === 'note' || row.kind === 'implant_status') return t(`perio.row.${row.kind}`);
    if (row.kind === 'recession_b') return t('perio.row.recession', { side: t('perio.side.buccal') });
    if (row.kind === 'recession_l') return t('perio.row.recession', { side: row.arch === 'upper' ? t('perio.side.palatal') : t('perio.side.lingual') });
    const side = row.side === 'buccal' ? t('perio.side.buccal') : row.arch === 'upper' ? t('perio.side.palatal') : t('perio.side.lingual');
    return `${side} · ${t(`perio.row.${row.kind}`)}`;
  };

  const renderCell = (row: RowDef, cell: Cell, rowIndex: number) => {
    const tooth = teeth[cell.tooth];
    const text = valueText(tooth, row.kind, cell.site);
    const skipped = tooth.skipped;
    const entry = tooth.sites[cell.site as SiteCode];
    const depth = row.kind === 'pd' ? entry?.probing_depth : null;
    const previousValue = row.kind === 'pd' ? previousDepth.get(`${cell.tooth}:${cell.site}`) : undefined;
    const rowName = t(`perio.row.${row.kind}`, { defaultValue: rowLabel(row) });
    const hasNote = row.kind === 'note' && !!tooth.notes;
    const inert = (row.kind === 'implant_status' && !tooth.implant) || row.kind === 'recession_b' || row.kind === 'recession_l';
    const aria =
      row.kind === 'mobility' || row.kind === 'note' || row.kind === 'implant_status' || row.kind === 'recession_b' || row.kind === 'recession_l'
        ? t('perio.grid.cell_tooth', { tooth: label(cell.tooth), row: rowName, value: text || t('perio.grid.empty') })
        : t('perio.grid.cell', { tooth: label(cell.tooth), site: siteName(cell.site), row: rowName, value: text || t('perio.grid.empty') });
    const current = cell.key === cursor;
    // FR-069 — highlight switches mark matching cells on the grid.
    const highlighted =
      (highlights.has('plaque') && row.kind === 'plaque' && !!entry?.plaque) ||
      (highlights.has('bleeding') && row.kind === 'marks' && !!entry?.bleeding) ||
      (highlights.has('five') && row.kind === 'pd' && depth === 5) ||
      (highlights.has('six') && row.kind === 'pd' && depth != null && depth >= 6);
    const paintable = row.kind === 'marks' || row.kind === 'plaque';
    // R21 — a value this row still carries from a copy (never edited since) is shown muted.
    const copyLayer: CopyLayer | null =
      row.kind === 'pd' ? 'pd' : row.kind === 'gm' ? 'gm' : row.kind === 'marks' ? 'bleeding' : row.kind === 'plaque' ? 'plaque' : row.kind === 'mobility' ? 'mobility' : row.kind === 'furcation' ? 'furcation' : null;
    const copied = !!copyLayer && tooth.copied_layers.includes(copyLayer);
    return (
      <div
        key={cell.key}
        role="gridcell"
        tabIndex={current ? 0 : -1}
        aria-label={aria}
        aria-readonly={readOnly || (row.kind === 'recession_b' || row.kind === 'recession_l') || undefined}
        aria-disabled={row.kind === 'implant_status' && !tooth.implant ? true : undefined}
        data-cell={cell.key}
        data-tooth={cell.tooth}
        data-site={cell.site}
        data-row={row.kind}
        data-skipped={skipped || undefined}
        data-bleeding={row.kind === 'marks' && entry?.bleeding ? 'true' : undefined}
        data-suppuration={row.kind === 'marks' && entry?.suppuration ? 'true' : undefined}
        data-plaque={row.kind === 'plaque' && entry?.plaque ? 'true' : undefined}
        data-deep={depth != null && depth >= 5 ? 'true' : undefined}
        data-highlighted={highlighted || undefined}
        data-copied={copied || undefined}
        onPointerDown={paintable && !readOnly ? (e) => beginPaint(rowIndex, cell.tooth, cell.site as SiteCode, e.shiftKey) : undefined}
        onPointerEnter={paintable && !readOnly ? () => continuePaint(rowIndex, cell.tooth, cell.site as SiteCode) : undefined}
        className={cn(
          'relative flex h-7 w-full min-w-0 cursor-pointer items-center justify-center border border-border text-sm tabular-nums',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          current ? 'bg-primary-light' : 'bg-surface',
          depth != null && depth >= 5 && 'bg-danger-bg font-semibold text-danger-text',
          skipped && 'opacity-40',
          inert && !skipped && 'text-text-secondary',
          copied && !skipped && 'text-text-faint italic',
          highlighted && 'ring-2 ring-inset ring-accent'
        )}
      >
        {row.kind === 'marks' ? (
          <span className="flex items-center gap-[2px]" aria-hidden="true">
            <span className={cn('h-2 w-2 rounded-full border border-border', entry?.bleeding ? 'border-danger bg-danger' : entry?.bleeding === false ? 'bg-border' : 'bg-transparent')} />
            <span className={cn('h-2 w-2 rounded-full border border-border', entry?.suppuration ? 'border-warning bg-warning' : 'bg-transparent')} />
          </span>
        ) : row.kind === 'plaque' ? (
          <span aria-hidden="true" className={cn('h-2.5 w-2.5 rounded-full border border-border', entry?.plaque ? 'border-accent bg-accent' : 'bg-transparent')} />
        ) : row.kind === 'note' ? (
          <StickyNote aria-hidden="true" className={cn('h-3.5 w-3.5', hasNote ? 'text-accent' : 'text-text-faint')} />
        ) : (
          <>
            {row.kind === 'furcation' && <span className="me-[2px] text-[9px] text-text-faint">{t(`perio.entrance.${cell.site}`)}</span>}
            {text}
            {previousValue != null && (
              <sup data-previous={previousValue} className="absolute end-[2px] top-0 text-[9px] font-normal text-text-faint">
                {previousValue}
              </sup>
            )}
          </>
        )}
      </div>
    );
  };

  const saveIcon = (state: SaveState | undefined, toothNumber: number) => {
    if (state === 'saving') return <Loader2 className="h-3 w-3 animate-spin" aria-label={t('perio.grid.saving')} />;
    if (state === 'saved') return <Check className="h-3 w-3 text-success" aria-label={t('perio.grid.saved')} />;
    if (state === 'error') return <AlertTriangle className="h-3 w-3 text-danger" aria-label={t('perio.grid.save_failed', { tooth: label(toothNumber) })} />;
    return null;
  };

  const failed = Object.entries(saveStates).filter(([, state]) => state === 'error').map(([n]) => Number(n));

  const toggleIndexSet = (set: PerioIndexSet) => {
    const next = shownIndices.includes(set) ? shownIndices.filter((s) => s !== set) : [...shownIndices, set];
    setPreference('perio_indices', next);
  };

  const recessionTooth = popover?.type === 'recession' ? teeth[popover.tooth] : null;
  const side = popover?.side;
  const suffix = side === 'b' ? '_b' : '_l';

  return (
    <div className="space-y-ds-3">
      <div className="flex flex-wrap items-center justify-between gap-ds-3">
        <div className="flex items-center gap-ds-3">
          <SegmentedControl<Pass>
            name="perio-pass"
            aria-label={t('perio.grid.pass.label')}
            options={[
              { value: 'pd', label: t('perio.grid.pass.depth') },
              { value: 'gm', label: t('perio.grid.pass.margin') },
            ]}
            value={pass}
            disabled={readOnly || entryMode === 'pairs'}
            onChange={(value) => value && switchPass(value)}
          />
          <Button type="button" variant="secondary" size="sm" onClick={() => setOrderDialogOpen(true)}>
            {t('perio.order.button')}
          </Button>
          {!readOnly && previous && onCopyLayers && (
            <>
              <span ref={copyButtonRef} className="inline-flex">
                <Button type="button" variant="secondary" size="sm" onClick={() => setCopyOpen((prev) => !prev)}>
                  {t('perio.copy.button')}
                </Button>
              </span>
              <Popover open={copyOpen} onClose={() => setCopyOpen(false)} anchor={copyButtonRef as RefObject<HTMLElement | null>} label={t('perio.copy.title')}>
                <div className="flex w-64 flex-col gap-ds-3 p-ds-3">
                  {copyError && <Alert variant="error">{copyError}</Alert>}
                  <p className="text-sm font-semibold text-text">{t('perio.copy.layers')}</p>
                  {COPY_LAYERS.map((layer) => {
                    const disabled = layerHasValue(layer);
                    return (
                      <Checkbox
                        key={layer}
                        label={t(`perio.copy.layer.${layer}`)}
                        hint={disabled ? t('perio.copy.disabled_not_empty') : undefined}
                        checked={copySelection.has(layer)}
                        disabled={disabled}
                        onChange={() => toggleCopySelection(layer)}
                      />
                    );
                  })}
                  <div className="flex justify-end">
                    <Button type="button" size="sm" disabled={copySelection.size === 0} onClick={() => void applyCopy()}>
                      {t('perio.copy.apply')}
                    </Button>
                  </div>
                </div>
              </Popover>
            </>
          )}
          {!readOnly && lastCopiedLayers && onUndoCopy && (
            <Chip onClick={() => void undoLastCopy()}>{t('perio.copy.undo')}</Chip>
          )}
          <span ref={indicesButtonRef} className="inline-flex">
            <Button type="button" variant="secondary" size="sm" onClick={() => setIndicesOpen((prev) => !prev)}>
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              {t('perio.indices.button')}
            </Button>
          </span>
          <Popover
            open={indicesOpen}
            onClose={() => setIndicesOpen(false)}
            anchor={indicesButtonRef as RefObject<HTMLElement | null>}
            label={t('perio.indices.button')}
          >
            <div className="flex flex-col gap-ds-2 p-ds-3">
              {PERIO_INDEX_SETS.map((set) => (
                <Checkbox key={set} label={t(`perio.indices.${set}`)} checked={shownIndices.includes(set)} onChange={() => toggleIndexSet(set)} />
              ))}
            </div>
          </Popover>
        </div>
        <div className="flex flex-wrap items-center gap-ds-3">
          <div className="flex flex-wrap items-center gap-ds-2" role="group" aria-label={t('perio.grid.highlights.label')}>
            {(['plaque', 'bleeding', 'five', 'six'] as const).map((key) => (
              <Chip key={key} pressed={highlights.has(key)} onClick={() => toggleHighlight(key)}>
                {t(`perio.grid.highlights.${key}`)}
              </Chip>
            ))}
          </div>
          {!readOnly && unrecordedBleedingSites > 0 && (
            <Button variant="secondary" size="sm" onClick={recordNoBleedingElsewhere}>
              {t('perio.grid.no_bleeding_elsewhere', { count: unrecordedBleedingSites })}
            </Button>
          )}
          {!readOnly && <DictationControl onAction={applyDictationAction} />}
        </div>
        <p className="max-w-[60ch] text-sm text-text-faint">
          {t('perio.grid.help')}
          {onToothHistory && ` ${t('toothHistory.grid_shortcut')}`}
        </p>
      </div>

      {failed.map((n) => (
        <Alert key={`err-${n}`} variant="error">
          <div className="flex flex-wrap items-center justify-between gap-ds-2">
            <span>{t('perio.grid.save_failed', { tooth: label(n) })}</span>
            <Button size="sm" variant="secondary" onClick={() => void saveTooth(n)}>{t('perio.grid.retry')}</Button>
          </div>
        </Alert>
      ))}
      {overwritten.map((n) => (
        <Alert key={`ow-${n}`} variant="info" onDismiss={() => setOverwritten((prev) => prev.filter((x) => x !== n))}>
          {t('perio.grid.overwritten', { tooth: label(n) })}
        </Alert>
      ))}

      <div className="overflow-x-auto">
        <div
          ref={rootRef}
          role="grid"
          aria-label={t('perio.grid.label')}
          dir="ltr"
          data-testid="perio-grid"
          style={{ minWidth: '1240px' }}
          onKeyDown={onKeyDown}
          onFocus={onFocus}
          onBlur={onBlur}
          onClick={onCellClick}
        >
          {(['upper', 'lower'] as Arch[]).map((arch) => (
            <div key={arch} className="mb-ds-4">
              <div role="row" style={template} className="mb-[2px]">
                <div role="rowheader" />
                {ARCH_TEETH[arch].map((n) => {
                  const state = saveStates[n];
                  return (
                    <div
                      key={n}
                      role="columnheader"
                      data-tooth-header={n}
                      data-save={state}
                      style={{ gridColumn: 'span 3' }}
                      className={cn('flex flex-col items-center gap-[2px] text-sm font-semibold', teeth[n].skipped && 'opacity-40')}
                    >
                      <span className="flex items-center gap-[2px]">
                        {label(n)}
                        {saveIcon(state, n)}
                        {onToothHistory && (
                          // Outside the grid's tab order like the skip chip: the keyboard path is H on a cell.
                          <Chip
                            size="sm"
                            tabIndex={-1}
                            aria-label={t('toothHistory.open_for', { label: label(n) })}
                            title={t('toothHistory.open_for', { label: label(n) })}
                            className="px-[3px] py-[1px]"
                            onClick={() => onToothHistory(n)}
                          >
                            <HistoryIcon className="h-3 w-3" aria-hidden="true" />
                          </Chip>
                        )}
                      </span>
                      <Chip
                        size="sm"
                        pressed={teeth[n].skipped}
                        disabled={readOnly}
                        tabIndex={-1}
                        className="px-ds-2 text-[10px]"
                        onClick={() => {
                          toggleSkip(n);
                          void saveTooth(n);
                        }}
                      >
                        {teeth[n].skipped ? t('perio.grid.unskip') : t('perio.grid.skip')}
                      </Chip>
                    </div>
                  );
                })}
              </div>
              {visibleRows.map((row, r) =>
                row.arch !== arch ? null : (
                  <div key={row.id} role="row" style={template} data-row-id={row.id}>
                    {row.kind === 'marks' || row.kind === 'plaque' ? (
                      <div
                        role="rowheader"
                        tabIndex={readOnly ? -1 : 0}
                        aria-label={t('perio.grid.row_header_label', { row: rowLabel(row) })}
                        data-row-header={row.id}
                        className={cn(
                          'flex cursor-pointer items-center pe-ds-2 text-sm text-text-secondary',
                          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
                        )}
                        onClick={(e) => fillRow(r, e.shiftKey)}
                        onKeyDown={(e) => {
                          if (e.code === 'Space' || e.code === 'Enter') {
                            e.preventDefault();
                            fillRow(r, e.shiftKey);
                          }
                        }}
                      >
                        {rowLabel(row)}
                      </div>
                    ) : (
                      <div role="rowheader" className="flex items-center pe-ds-2 text-sm text-text-secondary">{rowLabel(row)}</div>
                    )}
                    {TOOTH_SINGLE_KINDS.has(row.kind) || row.kind === 'furcation' ? (
                      ARCH_TEETH[arch].map((n) => (
                        <div key={n} role="presentation" style={{ gridColumn: 'span 3' }} className="flex">
                          {rowCells[r].filter((cell) => cell.tooth === n).map((cell) => (
                            <div key={cell.key} className="flex flex-1">
                              {renderCell(row, cell, r)}
                            </div>
                          ))}
                          {row.kind === 'furcation' && rowCells[r].every((cell) => cell.tooth !== n) && <div className="flex-1" />}
                        </div>
                      ))
                    ) : IMPLANT_ONLY_KINDS.has(row.kind) ? (
                      ARCH_TEETH[arch].map((n) => (
                        <div key={n} role="presentation" style={{ gridColumn: 'span 3' }} className="flex">
                          {rowCells[r].filter((cell) => cell.tooth === n).length > 0
                            ? rowCells[r].filter((cell) => cell.tooth === n).map((cell) => (
                                <div key={cell.key} className="flex flex-1">
                                  {renderCell(row, cell, r)}
                                </div>
                              ))
                            : <div className="flex-1" />}
                        </div>
                      ))
                    ) : (
                      rowCells[r].map((cell) => renderCell(row, cell, r))
                    )}
                  </div>
                )
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="sr-only" aria-live="polite" data-testid="perio-announce">{announce}</div>

      <Popover
        open={popover?.type === 'note'}
        onClose={() => setPopover(null)}
        anchor={popoverAnchorRef as RefObject<HTMLElement | null>}
        label={t('perio.note.title')}
        trapFocus
      >
        <div className="flex w-72 flex-col gap-ds-3 p-ds-3">
          <Textarea
            name="perio-tooth-note"
            label={t('perio.note.title')}
            value={noteDraft}
            maxLength={500}
            onChange={(e) => setNoteDraft(e.target.value)}
            rows={3}
          />
          <div className="flex justify-end gap-ds-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setPopover(null)}>{t('common.cancel')}</Button>
            <Button type="button" size="sm" onClick={saveNote}>{t('common.save')}</Button>
          </div>
        </div>
      </Popover>

      <Popover
        open={popover?.type === 'recession'}
        onClose={closeRecessionPopover}
        anchor={popoverAnchorRef as RefObject<HTMLElement | null>}
        label={t('perio.recession.title')}
        trapFocus
      >
        {recessionTooth && side && (
          <div className="flex w-72 flex-col gap-ds-3 p-ds-3">
            <p className="text-sm font-semibold text-text">
              {t('perio.recession.title')} · {label(recessionTooth.tooth_number)} · {side === 'b' ? t('perio.side.buccal') : t('perio.side.lingual')}
            </p>
            {side === 'b' && (
              <Select
                name="perio-recession-phenotype"
                label={t('perio.recession.phenotype')}
                value={recessionTooth.phenotype ?? ''}
                placeholder={t('common.not_recorded')}
                options={PHENOTYPE_OPTIONS.map((value) => ({ value, label: t(`perio.phenotype.${value}`) }))}
                onChange={(e) => edit(recessionTooth.tooth_number, (draft) => void (draft.phenotype = (e.target.value || null) as GingivalPhenotype | null))}
              />
            )}
            <Input
              type="number"
              name="perio-recession-ktw"
              label={t('perio.recession.ktw')}
              min={0}
              max={MAX_KTW}
              value={recessionTooth[`ktw${suffix}` as 'ktw_b' | 'ktw_l'] ?? ''}
              onChange={(e) => {
                const value = e.target.value === '' ? null : Math.max(0, Math.min(MAX_KTW, Number(e.target.value)));
                edit(recessionTooth.tooth_number, (draft) => void ((draft as unknown as Record<string, unknown>)[`ktw${suffix}`] = value));
              }}
            />
            <Input
              type="number"
              name="perio-recession-miller"
              label={t('perio.recession.miller')}
              min={MIN_MILLER}
              max={MAX_MILLER}
              value={recessionTooth[`miller${suffix}` as 'miller_b' | 'miller_l'] ?? ''}
              onChange={(e) => {
                const raw = e.target.value;
                const value = raw === '' ? null : Math.max(MIN_MILLER, Math.min(MAX_MILLER, Number(raw)));
                edit(recessionTooth.tooth_number, (draft) => void ((draft as unknown as Record<string, unknown>)[`miller${suffix}`] = value));
              }}
            />
            <Checkbox
              label={t('perio.recession.cej_visible')}
              checked={!!recessionTooth[`cej_visible${suffix}` as 'cej_visible_b' | 'cej_visible_l']}
              onChange={(e) => edit(recessionTooth.tooth_number, (draft) => void ((draft as unknown as Record<string, unknown>)[`cej_visible${suffix}`] = e.target.checked))}
            />
            <Checkbox
              label={t('perio.recession.step')}
              checked={!!recessionTooth[`step${suffix}` as 'step_b' | 'step_l']}
              onChange={(e) => edit(recessionTooth.tooth_number, (draft) => void ((draft as unknown as Record<string, unknown>)[`step${suffix}`] = e.target.checked))}
            />
            <p className="text-sm text-text-secondary">
              {t('perio.recession.cairo')}: <span className="font-semibold">{(cairoType(recessionTooth, side === 'b' ? 'buccal' : 'lingual') as CairoType | null) ?? t('common.not_recorded')}</span>
            </p>
            <div className="flex justify-end">
              <Button type="button" size="sm" onClick={closeRecessionPopover}>{t('common.done')}</Button>
            </div>
          </div>
        )}
      </Popover>

      <PerioOrderDialog open={orderDialogOpen} onClose={() => setOrderDialogOpen(false)} />
    </div>
  );
}

export default PerioEntryGrid;
