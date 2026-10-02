import { useEffect, useState, type RefObject } from 'react';

/** The element that scrolls the page (AppShell's `<main>`); the window outside the shell (tests, standalone pages). */
const pageScroller = () => document.getElementById('app-main');

/**
 * 021 smoke walk 1 (FR-001): whether a pinned page header should condense — once the page has scrolled past the full
 * header, until it is back near the top. The two thresholds keep it steady: condensing shortens the page by about the
 * header's height (and a browser that anchors the scroll position moves it by as much), so it condenses only beyond the
 * full height and opens again only close to the top.
 */
export function useCondensedHeader(header: RefObject<HTMLElement | null>, releaseAt = 24): boolean {
  const [condensed, setCondensed] = useState(false);

  useEffect(() => {
    const scroller = pageScroller();
    const target: HTMLElement | Window = scroller ?? window;
    const onScroll = () => {
      const top = scroller ? scroller.scrollTop : window.scrollY;
      const full = header.current?.offsetHeight ?? 0;
      setCondensed((was) => (was ? top > releaseAt : top > Math.max(full, releaseAt * 2)));
    };
    onScroll();
    target.addEventListener('scroll', onScroll, { passive: true });
    return () => target.removeEventListener('scroll', onScroll);
  }, [header, releaseAt]);

  return condensed;
}

export default useCondensedHeader;
