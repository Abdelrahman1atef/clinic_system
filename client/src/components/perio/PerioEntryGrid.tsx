import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, History as HistoryIcon, Loader2 } from 'lucide-react';
import type { PerioExamDetail, PerioSite, PerioTooth, SaveToothBody, SaveToothResult } from '../../api/perio';
import { Alert, Button, Chip, SegmentedControl, cn } from '../ui';
import { PERMANENT_TEETH, toothLabel, type LabelMode } from '../dental/teeth';
import { ARCH_TEETH, BUCCAL_SITES, LINGUAL_SITES, screenSites, type Arch } from './layout';
import { PROBING_ORDER, furcationEntrances, type FurcationEntrance, type PerioSide, type SiteCode } from './metrics';

/**
 * Spec §10 (v1.12) P4/P5 and 019 research R6: the keyboard-first entry grid. A `role="grid"` of divs (no raw inputs)
 * with roving focus, typed values that advance along the probing path, marks toggled on the last site, and a
 * per-tooth save when the cursor leaves the tooth (never losing typed values).
 */

export interface PerioEntryGridProps {
  exam: PerioExamDetail;
  previous?: PerioExamDetail | null;
  readOnly: boolean;
  labelMode: LabelMode;
  onSaveTooth: (toothNumber: number, body: SaveToothBody) => Promise<SaveToothResult>;
  /** 021 US2 (FR-012): opens a tooth's history — a *History* action on each tooth header and the H key on a cell. */
  onToothHistory?: (toothNumber: number) => void;
}

type RowKind = 'pd' | 'gm' | 'marks' | 'mobility' | 'furcation';
type Pass = 'pd' | 'gm';
type SaveState = 'saving' | 'saved' | 'error';

interface RowDef {
  id: string;
  arch: Arch;
  kind: RowKind;
  side?: PerioSide;
}

interface Cell {
  key: string;
  tooth: number;
  site: string;
  x: number;
}

const ROWS: RowDef[] = [
  { id: 'u-mobility', arch: 'upper', kind: 'mobility' },
  { id: 'u-furcation', arch: 'upper', kind: 'furcation' },
  { id: 'u-b-pd', arch: 'upper', kind: 'pd', side: 'buccal' },
  { id: 'u-b-gm', arch: 'upper', kind: 'gm', side: 'buccal' },
  { id: 'u-b-marks', arch: 'upper', kind: 'marks', side: 'buccal' },
  { id: 'u-l-pd', arch: 'upper', kind: 'pd', side: 'lingual' },
  { id: 'u-l-gm', arch: 'upper', kind: 'gm', side: 'lingual' },
  { id: 'u-l-marks', arch: 'upper', kind: 'marks', side: 'lingual' },
  { id: 'l-l-pd', arch: 'lower', kind: 'pd', side: 'lingual' },
  { id: 'l-l-gm', arch: 'lower', kind: 'gm', side: 'lingual' },
  { id: 'l-l-marks', arch: 'lower', kind: 'marks', side: 'lingual' },
  { id: 'l-b-pd', arch: 'lower', kind: 'pd', side: 'buccal' },
  { id: 'l-b-gm', arch: 'lower', kind: 'gm', side: 'buccal' },
  { id: 'l-b-marks', arch: 'lower', kind: 'marks', side: 'buccal' },
  { id: 'l-furcation', arch: 'lower', kind: 'furcation' },
  { id: 'l-mobility', arch: 'lower', kind: 'mobility' },
];

const MAX_DEPTH = 15;
const MAX_GRADE = 3;

const cellKey = (tooth: number, row: RowKind, site: string) => `${tooth}:${row}:${site}`;
const parseKey = (key: string) => {
  const [tooth, row, site] = key.split(':');
  return { tooth: Number(tooth), row: row as RowKind, site };
};

const blankSite = (): PerioSite => ({ probing_depth: null, gingival_margin: null, bleeding: false, suppuration: false, attachment_level: null });

const cloneTooth = (tooth: PerioTooth): PerioTooth => ({
  ...tooth,
  furcation: { ...tooth.furcation },
  sites: Object.fromEntries(Object.entries(tooth.sites).map(([code, site]) => [code, { ...site }])),
});

const SITE_FIELDS = ['probing_depth', 'gingival_margin', 'bleeding', 'suppuration'] as const;

/** What changed in a tooth since the last save, in the shape the API takes (omitted fields stay unchanged). */
const diffTooth = (local: PerioTooth, base: PerioTooth): SaveToothBody | null => {
  const body: SaveToothBody = {};
  if (local.skipped !== base.skipped) body.skipped = local.skipped;
  if (local.mobility !== base.mobility) body.mobility = local.mobility;
  for (const entrance of ['b', 'l', 'm', 'd'] as FurcationEntrance[]) {
    if (local.furcation[entrance] !== base.furcation[entrance]) (body.furcation ??= {})[entrance] = local.furcation[entrance];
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

export function PerioEntryGrid({ exam, previous, readOnly, labelMode, onSaveTooth, onToothHistory }: PerioEntryGridProps) {
  const { t } = useTranslation();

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

  const startKey = useMemo(() => {
    const step = PROBING_ORDER.find((s) => !initial[s.tooth]?.skipped) ?? PROBING_ORDER[0];
    return cellKey(step.tooth, 'pd', step.site);
  }, [initial]);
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

  const rowCells = useMemo(() => {
    const implants = new Set(exam.teeth.filter((tooth) => tooth.implant).map((tooth) => tooth.tooth_number));
    return ROWS.map((row) => {
      const cells: Cell[] = [];
      ARCH_TEETH[row.arch].forEach((tooth, column) => {
        if (row.kind === 'mobility') cells.push({ key: cellKey(tooth, 'mobility', '-'), tooth, site: '-', x: column * 3 + 1 });
        else if (row.kind === 'furcation') {
          const entrances = implants.has(tooth) ? [] : furcationEntrances(tooth);
          entrances.forEach((entrance, i) =>
            cells.push({ key: cellKey(tooth, 'furcation', entrance), tooth, site: entrance, x: column * 3 + i + (3 - entrances.length) / 2 }));
        } else {
          screenSites(column, row.side as PerioSide).forEach((site, i) => cells.push({ key: cellKey(tooth, row.kind, site), tooth, site, x: column * 3 + i }));
        }
      });
      return cells;
    });
  }, [exam.teeth]);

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
  useEffect(() => {
    onSaveRef.current = onSaveTooth;
    flushRef.current = flushAll;
  });

  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flushRef.current();
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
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
      else if (row === 'mobility') draft.mobility = value;
      else if (row === 'furcation') draft.furcation[site as FurcationEntrance] = value;
    });

  const toggleMark = (tooth: number, site: SiteCode, mark: 'bleeding' | 'suppuration') => {
    if (teethRef.current[tooth]?.skipped) return;
    edit(tooth, (draft) => {
      const entry = siteOf(draft, site);
      entry[mark] = !entry[mark];
    });
  };

  const toggleSkip = (tooth: number) => edit(tooth, (draft) => void (draft.skipped = !draft.skipped));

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

  const nextStepKey = (tooth: number, site: string, kind: Pass): string | null => {
    const index = PROBING_ORDER.findIndex((s) => s.tooth === tooth && s.site === site);
    for (let i = index + 1; i < PROBING_ORDER.length; i += 1) {
      const step = PROBING_ORDER[i];
      if (!teethRef.current[step.tooth]?.skipped) return cellKey(step.tooth, kind, step.site);
    }
    return null;
  };

  const siteName = (site: string) => t(`perio.site.${site}`);
  const label = (tooth: number) => toothLabel(PERMANENT_TEETH[tooth - 1], labelMode);

  const enterDigit = (digit: number) => {
    const { tooth, row, site } = parseKey(cursorRef.current);
    if (teethRef.current[tooth]?.skipped) return;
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
      // Mobility and furcation cells move along their row.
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
        entry.bleeding = false;
        entry.suppuration = false;
      });
    } else setValue(tooth, row, site, null);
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
        if (row === 'marks') {
          e.preventDefault();
          toggleMark(tooth, site as SiteCode, 'bleeding');
        }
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
    if (!target || target.dataset.row !== 'marks') return;
    toggleMark(Number(target.dataset.tooth), target.dataset.site as SiteCode, e.shiftKey ? 'suppuration' : 'bleeding');
  };

  // ---- rendering ------------------------------------------------------------------------------------------

  const template = { display: 'grid', gridTemplateColumns: '9rem repeat(48, minmax(22px, 1fr))' } as const;

  const valueText = (tooth: PerioTooth, row: RowKind, site: string): string => {
    if (row === 'pd') return tooth.sites[site as SiteCode]?.probing_depth?.toString() ?? '';
    if (row === 'gm') return tooth.sites[site as SiteCode]?.gingival_margin?.toString() ?? '';
    if (row === 'mobility') return tooth.mobility?.toString() ?? '';
    if (row === 'furcation') return tooth.furcation[site as FurcationEntrance]?.toString() ?? '';
    const entry = tooth.sites[site as SiteCode];
    return [entry?.bleeding ? t('perio.legend.bop') : '', entry?.suppuration ? t('perio.legend.sup') : ''].filter(Boolean).join(', ');
  };

  const rowLabel = (row: RowDef) => {
    if (row.kind === 'mobility' || row.kind === 'furcation') return t(`perio.row.${row.kind}`);
    const side = row.side === 'buccal' ? t('perio.side.buccal') : row.arch === 'upper' ? t('perio.side.palatal') : t('perio.side.lingual');
    return `${side} · ${t(`perio.row.${row.kind}`)}`;
  };

  const renderCell = (row: RowDef, cell: Cell) => {
    const tooth = teeth[cell.tooth];
    const text = valueText(tooth, row.kind, cell.site);
    const skipped = tooth.skipped;
    const entry = tooth.sites[cell.site as SiteCode];
    const depth = row.kind === 'pd' ? entry?.probing_depth : null;
    const previousValue = row.kind === 'pd' ? previousDepth.get(`${cell.tooth}:${cell.site}`) : undefined;
    const rowName = t(`perio.row.${row.kind}`);
    const aria =
      row.kind === 'mobility'
        ? t('perio.grid.cell_tooth', { tooth: label(cell.tooth), row: rowName, value: text || t('perio.grid.empty') })
        : t('perio.grid.cell', { tooth: label(cell.tooth), site: siteName(cell.site), row: rowName, value: text || t('perio.grid.empty') });
    const current = cell.key === cursor;
    return (
      <div
        key={cell.key}
        role="gridcell"
        tabIndex={current ? 0 : -1}
        aria-label={aria}
        aria-readonly={readOnly || undefined}
        data-cell={cell.key}
        data-tooth={cell.tooth}
        data-site={cell.site}
        data-row={row.kind}
        data-skipped={skipped || undefined}
        data-bleeding={row.kind === 'marks' && entry?.bleeding ? 'true' : undefined}
        data-suppuration={row.kind === 'marks' && entry?.suppuration ? 'true' : undefined}
        data-deep={depth != null && depth >= 5 ? 'true' : undefined}
        className={cn(
          'relative flex h-7 w-full min-w-0 cursor-pointer items-center justify-center border border-border text-sm tabular-nums',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          current ? 'bg-primary-light' : 'bg-surface',
          depth != null && depth >= 5 && 'bg-danger-bg font-semibold text-danger-text',
          skipped && 'opacity-40'
        )}
      >
        {row.kind === 'marks' ? (
          <span className="flex items-center gap-[2px]" aria-hidden="true">
            <span className={cn('h-2 w-2 rounded-full border border-border', entry?.bleeding ? 'border-danger bg-danger' : 'bg-transparent')} />
            <span className={cn('h-2 w-2 rounded-full border border-border', entry?.suppuration ? 'border-warning bg-warning' : 'bg-transparent')} />
          </span>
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

  return (
    <div className="space-y-ds-3">
      <div className="flex flex-wrap items-center justify-between gap-ds-3">
        <SegmentedControl<Pass>
          name="perio-pass"
          aria-label={t('perio.grid.pass.label')}
          options={[
            { value: 'pd', label: t('perio.grid.pass.depth') },
            { value: 'gm', label: t('perio.grid.pass.margin') },
          ]}
          value={pass}
          disabled={readOnly}
          onChange={(value) => value && switchPass(value)}
        />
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
              {ROWS.map((row, r) =>
                row.arch !== arch ? null : (
                  <div key={row.id} role="row" style={template} data-row-id={row.id}>
                    <div role="rowheader" className="flex items-center pe-ds-2 text-sm text-text-secondary">{rowLabel(row)}</div>
                    {row.kind === 'mobility' || row.kind === 'furcation' ? (
                      ARCH_TEETH[arch].map((n) => (
                        <div key={n} role="presentation" style={{ gridColumn: 'span 3' }} className="flex">
                          {rowCells[r].filter((cell) => cell.tooth === n).map((cell) => (
                            <div key={cell.key} className="flex flex-1">
                              {renderCell(row, cell)}
                            </div>
                          ))}
                          {row.kind === 'furcation' && rowCells[r].every((cell) => cell.tooth !== n) && <div className="flex-1" />}
                        </div>
                      ))
                    ) : (
                      rowCells[r].map((cell) => renderCell(row, cell))
                    )}
                  </div>
                )
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="sr-only" aria-live="polite" data-testid="perio-announce">{announce}</div>
    </div>
  );
}

export default PerioEntryGrid;
