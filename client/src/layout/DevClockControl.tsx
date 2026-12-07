import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Clock } from 'lucide-react';
import { Badge, Button, Input, Modal } from '../components/ui';
import * as devClock from '../api/dev-clock';
import { reloadPage } from '../utils/reloadPage';

/**
 * DEVELOPMENT ONLY (feature 055): the header dev clock — moves the API clock and the app clock together. TopHeader
 * loads it lazily behind `import.meta.env.DEV`. Renders nothing when the server does not offer the clock (flag off).
 * Every change calls the API and reloads the page so every screen starts again on the simulated day.
 */
const DAY_MS = 86_400_000;

export default function DevClockControl() {
  const { t } = useTranslation();
  const [clock, setClock] = useState<devClock.DevClock | null>(null);
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    devClock.getClock().then(
      (c) => {
        if (!cancelled) setClock(c);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, []);

  if (!clock) return null;

  const simulated = clock.offset_ms !== 0;
  const label = simulated ? t('dev_clock.simulated', { date: clock.today }) : t('dev_clock.real');

  const run = async (change: () => Promise<devClock.DevClock>) => {
    setBusy(true);
    try {
      await change();
      reloadPage();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          setDate(clock.today);
          setOpen(true);
        }}
        aria-label={t('dev_clock.open')}
        title={t('dev_clock.open')}
      >
        <Clock className="h-4 w-4" aria-hidden="true" />
        <Badge variant={simulated ? 'warning' : 'neutral'}>
          {label}
        </Badge>
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('dev_clock.title')}
        size="sm"
        footer={
          <Button variant="secondary" onClick={() => setOpen(false)}>
            {t('dev_clock.close')}
          </Button>
        }
      >
        <div className="flex flex-col gap-ds-3">
          <p className="text-sm text-text-muted">{t('dev_clock.hint')}</p>
          <p className="text-md">{label}</p>
          <div className="flex gap-ds-2">
            <Button variant="secondary" disabled={busy} onClick={() => run(() => devClock.setClockOffset(clock.offset_ms - DAY_MS))}>
              {t('dev_clock.minus_day')}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => run(() => devClock.setClockOffset(clock.offset_ms + DAY_MS))}>
              {t('dev_clock.plus_day')}
            </Button>
            <Button variant="secondary" disabled={busy || !simulated} onClick={() => run(devClock.resetClock)}>
              {t('dev_clock.reset')}
            </Button>
          </div>
          <Input type="date" name="dev_clock_date" label={t('dev_clock.date')} value={date} onChange={(e) => setDate(e.target.value)} />
          <Button disabled={busy || !date} onClick={() => run(() => devClock.setClockDate(date))}>
            {t('dev_clock.apply')}
          </Button>
        </div>
      </Modal>
    </>
  );
}
