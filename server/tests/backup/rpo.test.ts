import { jest, describe, it, expect } from '@jest/globals';
import { status, RPO_TARGET_SECONDS, CLOCK_SKEW_TOLERANCE_SECONDS } from '../../src/modules/backup/backup.service';
import * as repository from '../../src/modules/backup/backup.repository';

/**
 * T036-02 (079 WP-05): the recovery point as a number. The four cases that matter are the two boundaries and the two that are not an age at all -
 * no success to measure from, and a success dated in the future, which is a wrong clock rather than a perfect backup.
 */
jest.mock('../../src/modules/backup/backup.repository', () => ({ latest: jest.fn(), count: jest.fn() }));


const now = new Date('2026-12-18T00:00:00Z');
const successAt = (secondsAgo: number) => ({
  started_at: new Date(now.getTime() - (secondsAgo + 60) * 1000),
  finished_at: new Date(now.getTime() - secondsAgo * 1000),
  outcome: 'success',
  reason: null,
  detail: null,
  target_kind: 'remote',
  documents: 0,
  attempt_id: 'attempt-1',
  scope: 'database_and_documents',
});

const arrange = (success: ReturnType<typeof successAt> | null) => {
  jest.mocked(repository.latest).mockImplementation(async (outcome) => (outcome === 'success' ? success : null));
  jest.mocked(repository.count).mockResolvedValue(success ? 1 : 0);
};

describe('the recovery point objective', () => {
  it('is within target exactly at the target, not one second past it', async () => {
    arrange(successAt(RPO_TARGET_SECONDS));
    expect((await status(now)).rpo_within_target).toBe(true);
    expect((await status(now)).rpo_seconds).toBe(RPO_TARGET_SECONDS);

    arrange(successAt(RPO_TARGET_SECONDS + 1));
    const over = await status(now);
    expect(over.rpo_seconds).toBe(RPO_TARGET_SECONDS + 1);
    expect(over.rpo_within_target).toBe(false);
  });

  it('has no number when nothing has ever succeeded', async () => {
    arrange(null);
    const s = await status(now);
    expect(s.rpo_seconds).toBeNull();
    expect(s.rpo_within_target).toBeNull();
    expect(s.clock_skew).toBe(false);
  });

  it('has no number when the newest success is dated in the future', async () => {
    // A clock that is wrong must not read as a perfect recovery point: zero seconds of loss is the one answer that would look best and be false.
    arrange(successAt(-(CLOCK_SKEW_TOLERANCE_SECONDS + 60)));
    const s = await status(now);
    expect(s.clock_skew).toBe(true);
    expect(s.rpo_seconds).toBeNull();
    expect(s.rpo_within_target).toBeNull();
  });

  it('tolerates a few seconds of skew, because that is a clock being a clock', async () => {
    arrange(successAt(-30));
    const s = await status(now);
    expect(s.clock_skew).toBe(false);
    expect(s.rpo_seconds).toBe(0);
    expect(s.rpo_within_target).toBe(true);
  });

  it('states the target it is measuring against', async () => {
    arrange(successAt(600));
    expect((await status(now)).rpo_target_seconds).toBe(3600);
  });
});
