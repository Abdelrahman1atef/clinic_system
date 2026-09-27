import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, cn } from '../ui';

export interface ProfileSection {
  id: string;
  label: string;
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * 014 research R3 (audit P1, S008-9): the patient profile's sections, one click away, in a bar that stays at the
 * top of the page while it scrolls. Only the sections the user may see are passed in.
 */
export default function ProfileSectionBar({ sections }: { sections: ProfileSection[] }) {
  const { t } = useTranslation();
  const [active, setActive] = useState(sections[0]?.id ?? '');

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: '-80px 0px -60% 0px' }
    );
    sections.forEach((s) => {
      const el = document.getElementById(s.id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, [sections]);

  const go = (id: string) => {
    setActive(id);
    document.getElementById(id)?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  };

  return (
    <nav
      aria-label={t('patient_profile.sections')}
      className="sticky top-0 z-20 -mx-ds-2 mb-ds-5 flex flex-wrap gap-ds-1 border-b border-border bg-bg px-ds-2 py-ds-2"
    >
      {sections.map((s) => (
        <Button
          key={s.id}
          variant="ghost"
          size="sm"
          aria-current={active === s.id ? 'true' : undefined}
          className={cn(active === s.id && 'bg-primary-light text-primary-strong hover:bg-primary-light')}
          onClick={() => go(s.id)}
        >
          {s.label}
        </Button>
      ))}
    </nav>
  );
}
