import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LayoutGrid, ListOrdered, Table2 } from 'lucide-react';
import { usePermissions } from '../hooks/usePermissions';
import type { TodayCard } from '../api/appointments';
import { TodayBoard } from '../components/appointments/TodayBoard';
import { WaitingFilters } from '../components/appointments/WaitingFilters';
import { WaitingTable } from '../components/appointments/WaitingTable';
import { NON_ARRIVAL_GROUPS, WAITING_GROUPS, type WaitingFilter } from '../components/appointments/waitingShared';
import { useTodayBoard } from '../components/appointments/useTodayBoard';
import { PreVisitPanel } from '../components/patients/PreVisitPanel';
import { Alert, Button, Modal, SegmentedControl, Skeleton } from '../components/ui';
import { setPreference, usePreference, type WaitingView } from '../preferences/store';

/** The element that scrolls the page (AppShell's `<main>`). */
const pageScroller = () => document.getElementById('app-main');

/** Today's waiting list, loaded and polled only while the panel is open. A row opens the pre-visit panel (US18). */
function QueuePanel({ onClose, onOpenCard }: { onClose: () => void; onOpenCard: (card: TodayCard, date: string) => void }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<WaitingFilter>('waiting');
  const { data, error, loading, refresh } = useTodayBoard({});
  const view = usePreference('waiting_view');
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (view !== 'table') return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [view]);

  return (
    <Modal open onClose={onClose} variant="sheet" side="end" size="md" title={t('topbar.queue_title')}>
      <div className="space-y-ds-3">
        <SegmentedControl<WaitingView>
          name="queue_waiting_view"
          aria-label={t('waiting.view_label')}
          size="sm"
          value={view}
          options={[
            { value: 'table', label: t('waiting.view.table'), icon: <Table2 className="h-4 w-4" aria-hidden="true" /> },
            { value: 'cards', label: t('waiting.view.cards'), icon: <LayoutGrid className="h-4 w-4" aria-hidden="true" /> },
          ]}
          onChange={(next) => next && setPreference('waiting_view', next)}
        />
        {error && <Alert variant="error">{error}</Alert>}
        {loading && !data ? (
          <div className="space-y-ds-3">
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton variant="block" />
          </div>
        ) : data ? (
          <>
            <WaitingFilters cards={data.cards} value={filter} onChange={setFilter} />
            {view === 'table' ? <WaitingTable
              cards={data.cards}
              filter={filter}
              boardDate={data.date}
              clinicToday={data.today}
              now={now}
              onChanged={() => void refresh()}
              onOpen={(card) => onOpenCard(card, data.date)}
            /> : <TodayBoard
              compact
              sharedWaitingView
              data={data}
              groups={[...WAITING_GROUPS[filter], ...NON_ARRIVAL_GROUPS]}
              onChanged={() => void refresh()}
              onOpen={(card) => onOpenCard(card, data.date)}
            />}
          </>
        ) : null}
      </div>
    </Modal>
  );
}

/**
 * 021 US17 (FR-111, research R31): the waiting-list button — today's board in compact form, in a side panel over any
 * page (a doctor inside a visit sees who is next). Closing it returns to the same place on the page; acting on a card
 * that opens another page (start a visit, open the patient) closes it.
 */
export default function QueueDrawerButton() {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  // 021 US18 (FR-113): the row the user selected — the pre-visit panel takes the waiting list's place (one dialog at a
  // time) and closing it goes back to the list.
  const [preview, setPreview] = useState<{ card: TodayCard; date: string } | null>(null);
  const scrollTop = useRef<number | null>(null);
  const openedOn = useRef(location.key);

  useEffect(() => {
    if ((open || preview) && location.key !== openedOn.current) {
      scrollTop.current = null;
      setOpen(false);
      setPreview(null);
    }
  }, [location.key, open, preview]);

  if (!can('appointments', 'read')) return null;

  const show = () => {
    scrollTop.current = pageScroller()?.scrollTop ?? null;
    openedOn.current = location.key;
    setOpen(true);
  };

  const close = () => {
    setOpen(false);
    const top = scrollTop.current;
    scrollTop.current = null;
    if (top === null) return;
    // After the panel has left the page (and the focus went back to this button).
    setTimeout(() => {
      const main = pageScroller();
      if (main) main.scrollTop = top;
    }, 0);
  };

  return (
    <>
      <Button variant="secondary" size="sm" aria-label={t('topbar.queue')} aria-haspopup="dialog" aria-expanded={open} onClick={show}>
        <ListOrdered className="h-4 w-4" aria-hidden="true" />
        <span className="hidden xl:inline">{t('topbar.queue')}</span>
      </Button>
      {open && (
        <QueuePanel
          onClose={close}
          onOpenCard={(card, date) => {
            setOpen(false);
            setPreview({ card, date });
          }}
        />
      )}
      {preview && (
        <PreVisitPanel
          open
          patientId={preview.card.patient.id}
          card={preview.card}
          date={preview.date}
          onClose={() => {
            setPreview(null);
            setOpen(true);
          }}
        />
      )}
    </>
  );
}
