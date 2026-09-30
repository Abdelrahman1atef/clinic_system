import { useEffect, useState } from 'react';

/**
 * 018 research R2: the id of the top-most section in view, for the visit's step bar. Same rule as the patient
 * profile's section bar (014). Without `IntersectionObserver` (jsdom, old browsers) it stays on the first id.
 */
export function useScrollSpy(ids: readonly string[], topOffset: number): string | null {
  const [active, setActive] = useState<string | null>(ids[0] ?? null);
  const key = ids.join('|');

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: `-${topOffset}px 0px -60% 0px` }
    );
    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
    // `ids` is compared by content through `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, topOffset]);

  return active ?? ids[0] ?? null;
}
