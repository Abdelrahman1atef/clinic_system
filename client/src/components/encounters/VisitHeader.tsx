import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, cn } from '../ui';

export function VisitHeader({ patientName, hasClinicalAlerts, children }: {
  patientName: string;
  hasClinicalAlerts: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const headerRef = useRef<HTMLDivElement>(null);
  const compactRef = useRef<HTMLDivElement>(null);
  const [pastHeader, setPastHeader] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const collapsed = pastHeader && !detailsOpen;

  useEffect(() => {
    const header = headerRef.current;
    const page = header?.parentElement;
    const scroller = header?.closest('#app-main');
    if (!header || !page) return;

    let threshold = 64;
    let wasPastHeader = pastHeader;
    const onScroll = () => {
      const isPastHeader = (scroller?.scrollTop ?? 0) >= threshold;
      if (isPastHeader === wasPastHeader) return;
      wasPastHeader = isPastHeader;
      setPastHeader(isPastHeader);
      if (!isPastHeader) setDetailsOpen(false);
    };
    const measure = () => {
      const fullHeight = header.offsetHeight;
      const padding = parseFloat(getComputedStyle(header).paddingTop) || 0;
      const visibleHeight = pastHeader ? compactRef.current?.offsetHeight ?? 0 : 0;
      threshold = Math.max(64, fullHeight - padding);
      header.style.setProperty('--visit-collapsed-top', `${-fullHeight}px`);
      page.style.setProperty('--visit-header-h', `${(collapsed ? 0 : fullHeight - padding) + visibleHeight + 8}px`);
      onScroll();
    };

    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(header);
    if (compactRef.current) observer?.observe(compactRef.current);
    scroller?.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer?.disconnect();
      scroller?.removeEventListener('scroll', onScroll);
    };
  }, [collapsed, pastHeader]);

  return (
    <div
      ref={headerRef}
      data-testid="visit-header"
      data-collapsed={collapsed}
      className={cn(
        'sticky z-20 -mx-ds-7 -mt-ds-7 mb-ds-4 border-b border-border bg-bg px-ds-7 pt-ds-7 shadow-xs',
        collapsed ? 'top-[var(--visit-collapsed-top)]' : '-top-ds-7',
      )}
    >
      {pastHeader && (
        <div ref={compactRef} className="absolute inset-x-0 top-full flex items-center justify-between gap-ds-2 border-b border-border bg-bg px-ds-7 py-ds-1 shadow-xs">
          <span className="min-w-0 truncate text-sm font-semibold text-text" dir="auto">{patientName}</span>
          <Button
            size="sm"
            variant="secondary"
            className="shrink-0"
            aria-controls="visit-header-details"
            aria-expanded={!collapsed}
            aria-describedby={collapsed && hasClinicalAlerts ? 'visit-header-alerts' : undefined}
            onClick={() => setDetailsOpen((open) => !open)}
          >
            {collapsed && hasClinicalAlerts && <AlertTriangle className="h-4 w-4 text-danger" aria-hidden="true" />}
            {t(collapsed ? 'encounter.show_visit_details' : 'encounter.hide_visit_details')}
          </Button>
          {collapsed && hasClinicalAlerts && <span id="visit-header-alerts" className="sr-only">{t('visit.strip.alerts')}</span>}
        </div>
      )}
      <div id="visit-header-details" inert={collapsed} aria-hidden={collapsed || undefined}>
        {children}
      </div>
    </div>
  );
}
