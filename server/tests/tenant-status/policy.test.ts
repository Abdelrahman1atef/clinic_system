import type { OrganizationStatus } from '@prisma/client';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import {
  JOB_STATUSES,
  bannerOf,
  bustStatus,
  canRunJobs,
  canSignIn,
  canWrite,
  statusOf,
} from '../../src/shared/tenant-status';

/** 027 T013 (MVP v1.22 §25 P11, P12): the status policy table, status × Owner / non-Owner. */
const ALL: OrganizationStatus[] = ['trialing', 'active', 'past_due', 'suspended', 'cancelled', 'deleted'];

// status -> [signIn owner, signIn non-owner, write, jobs, banner owner, banner non-owner]
const TABLE: Record<OrganizationStatus, [boolean, boolean, boolean, boolean, string | null, string | null]> = {
  trialing: [true, true, true, true, null, null],
  active: [true, true, true, true, null, null],
  past_due: [true, true, true, true, 'past_due', null],
  suspended: [true, true, false, false, 'suspended', 'suspended'],
  cancelled: [true, false, false, false, 'cancelled', null],
  // 034 (§25 L10): terminal — nobody, nothing.
  deleted: [false, false, false, false, null, null],
};

describe('tenant status policy (pure rules)', () => {
  it.each(ALL)('%s', (status) => {
    const [signInOwner, signInOther, write, jobs, bannerOwner, bannerOther] = TABLE[status];
    expect(canSignIn(status, true)).toBe(signInOwner);
    expect(canSignIn(status, false)).toBe(signInOther);
    expect(canWrite(status)).toBe(write);
    expect(canRunJobs(status)).toBe(jobs);
    expect(bannerOf(status, true)).toBe(bannerOwner);
    expect(bannerOf(status, false)).toBe(bannerOther);
  });

  // 079 (#358): the two trial banners are the only ones that ask the Owner to do something a clinic's own machine cannot do -
  // choose a plan, pay - so the local profile shows neither. Everything else still shows, because a suspended or cancelled
  // clinic is a fact whatever it was installed on.
  it('shows no trial banner where the installation has no trial', () => {
    const endsAt = new Date(Date.now() + 5 * 86_400_000);
    const local = { trial: false };
    expect(bannerOf('trialing', true, { endsAt }, local)).toBeNull();
    expect(bannerOf('past_due', true, { cause: 'trial_ended', endsAt }, local)).toBe('past_due');
    expect(bannerOf('suspended', true, { endsAt }, local)).toBe('suspended');
    expect(bannerOf('cancelled', true, { endsAt }, local)).toBe('cancelled');
    // And the hosted profile is untouched: the same clinic on the platform sees the countdown.
    expect(bannerOf('trialing', true, { endsAt }, { trial: true })).toBe('trial');
    expect(bannerOf('past_due', true, { cause: 'trial_ended', endsAt }, { trial: true })).toBe('trial_ended');
  });

  it('lists exactly the statuses whose jobs run', () => {
    expect([...JOB_STATUSES].sort()).toEqual(['active', 'past_due', 'trialing']);
    expect(ALL.filter(canRunJobs).sort()).toEqual([...JOB_STATUSES].sort());
  });
});

describe('statusOf (cached lookup)', () => {
  beforeEach(resetDb);
  afterAll(disconnectDb);

  it('reads the status and serves it from the cache until it is cleared', async () => {
    const org = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Cached' } });
    expect(await statusOf(org.id)).toBe('active');
    await prisma.organization.update({ where: { id: org.id }, data: { status: 'suspended' } });
    expect(await statusOf(org.id)).toBe('active');
    await bustStatus(org.id);
    expect(await statusOf(org.id)).toBe('suspended');
  });

  // 034 (§25 L10): an organisation that is gone lets nobody in — read as `deleted` (was `cancelled` before 034).
  it('reads an unknown organisation as deleted', async () => {
    expect(await statusOf('00000000-0000-4000-8000-000000000000')).toBe('deleted');
  });

  it('keeps the cache per organisation', async () => {
    const a = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'A' } });
    const b = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'B', status: 'suspended' } });
    expect(await statusOf(a.id)).toBe('active');
    expect(await statusOf(b.id)).toBe('suspended');
  });
});
