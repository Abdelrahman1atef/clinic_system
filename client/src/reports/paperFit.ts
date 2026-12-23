/**
 * Fitting a one-page document to its own content (issue #464): a short invoice used to print on a full A4 sheet with the foot at the bottom and half the
 * paper empty under the totals. The page is now as tall as the document needs, and only as tall as that, while a document that overflows keeps A4.
 *
 * react-pdf reports the laid-out tree of a build through `Document`'s `onRender` (`_INTERNAL__LAYOUT__DATA_`), so the height of the content is read from a
 * first build and the page is built again at that height. The two builds run inside `renderPdfBlob`, which builds one document at a time, so the request
 * below is set, read and cleared around a single build - the same shape as `printContext`.
 */
export interface MeasuredLayout {
  pages: number;
  /** The bottom edge of the last thing the document draws in the flow on the last page (an absolutely placed footer is not content). */
  contentBottom: number;
  /** The height of the paper the last page was laid out on. */
  pageHeight: number;
}

interface LayoutNode {
  box?: { top?: number; height?: number };
  style?: { position?: string };
  children?: LayoutNode[];
}

let measured: MeasuredLayout | null = null;
let requested: number | null = null;
let measuring = false;
let pinFoot = false;
let pinGap: number | null = null;

const bottomOf = (node: LayoutNode, floor: number): number => {
  let bottom = floor;
  for (const child of node.children ?? []) {
    const top = child.box?.top ?? 0;
    const height = child.box?.height ?? 0;
    // a footer (or a watermark) is placed against the page, not laid out in the flow: it must not make the page taller
    if (child.style?.position !== 'absolute') bottom = Math.max(bottom, top + height);
    bottom = bottomOf(child, bottom);
  }
  return bottom;
};

/** Reads the build react-pdf just laid out. Anything unexpected leaves `measured` empty, and the document keeps its paper size. */
export const noteLayout = (data: unknown) => {
  try {
    const root = data as LayoutNode & { children?: LayoutNode[] };
    const pages = root?.children ?? [];
    const last = pages[pages.length - 1] ?? { children: [] };
    measured = { pages: pages.length, contentBottom: bottomOf(last, 0), pageHeight: last.box?.height ?? 0 };
  } catch {
    measured = null;
  }
};

export const measuredLayout = (): MeasuredLayout | null => measured;
export const clearLayout = () => {
  measured = null;
  requested = null;
};
/**
 * True while the measuring build runs. The foot's spacer takes the room the page has left, so on a full sheet the content always reaches the bottom; while
 * measuring it is switched off and the tree reports the height the document actually needs.
 */
export const isMeasuring = (): boolean => measuring;
export const setMeasuring = (value: boolean) => {
  measuring = value;
};

/**
 * True for the build of a document that overflows: the foot is placed against the page (absolute, above the running footer) instead of ending the flow,
 * because the flow has no spare room left on its last page to push it down.
 */
export const isFootPinned = (): boolean => pinFoot;
export const setFootPinned = (value: boolean) => {
  pinFoot = value;
};

/**
 * The room left on the last page of a document that overflows, filled with a spacer so the foot lands at the foot of that page and nowhere else. Null when
 * the foot stays where the content ends.
 */
export const footGap = (): number | null => pinGap;
export const setFootGap = (value: number | null) => {
  pinGap = value;
};

/** The height the next build must use instead of the paper's own, or null for the paper size. */
export const requestedHeight = (): number | null => requested;
export const requestHeight = (height: number | null) => {
  requested = height;
};
