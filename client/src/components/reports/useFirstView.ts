import { useEffect, useRef, useState } from 'react';

/**
 * 025 contracts/ui.md (*RevenueTab*): whether an element has come into view at least once — a report section loads its
 * table the first time it is scrolled to, so the tab's first paint stays quick. Without `IntersectionObserver` (jsdom,
 * old browsers) the element counts as seen at once.
 */
export const useFirstView = <T extends Element>() => {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    const element = ref.current;
    if (seen || !element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { rootMargin: '200px 0px' }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [seen]);

  return { ref, seen };
};
