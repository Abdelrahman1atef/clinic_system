/**
 * 028 US12 (MVP v1.23 §26 G5, G10): the lead and demo-request state machines as data - one table, unit-tested, used by the
 * server and mirrored by the console. A lead moves forward along `LEAD_CHAIN` (skipping is allowed), can become *lost*
 * (a reason is required) or *nurture* from any open status, and *nurture* can only return to *contacted*; *won* and *lost*
 * are final.
 */
export const LEAD_CHAIN = ['new', 'contacted', 'qualified', 'demo_scheduled', 'trial', 'won'] as const;
export const LEAD_STATUSES = [...LEAD_CHAIN, 'lost', 'nurture'] as const;
export type LeadStatusName = (typeof LEAD_STATUSES)[number];

/** An open lead can still be worked: anything but *won* and *lost*. */
export const isOpen = (status: LeadStatusName): boolean => status !== 'won' && status !== 'lost';

const rank = (status: LeadStatusName): number => (LEAD_CHAIN as readonly string[]).indexOf(status);

/** True when `a` comes strictly before `b` on the forward chain (false for *lost* / *nurture*). */
export const isEarlier = (a: LeadStatusName, b: LeadStatusName): boolean => rank(a) >= 0 && rank(b) >= 0 && rank(a) < rank(b);

export const canTransition = (from: LeadStatusName, to: LeadStatusName): boolean => {
  if (from === to || !isOpen(from)) return false;
  if (to === 'lost' || to === 'nurture') return true;
  if (from === 'nurture') return to === 'contacted';
  return isEarlier(from, to);
};

export const DEMO_STATUSES = ['requested', 'scheduled', 'done', 'no_show', 'cancelled'] as const;
export type DemoStatusName = (typeof DEMO_STATUSES)[number];

const DEMO_NEXT: Readonly<Record<DemoStatusName, readonly DemoStatusName[]>> = {
  requested: ['scheduled', 'cancelled'],
  scheduled: ['done', 'no_show', 'cancelled'],
  done: [],
  no_show: [],
  cancelled: [],
};

export const canDemoTransition = (from: DemoStatusName, to: DemoStatusName): boolean => DEMO_NEXT[from].includes(to);
