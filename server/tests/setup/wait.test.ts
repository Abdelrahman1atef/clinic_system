import { waitFor } from './wait';

/**
 * The helper that replaces a fixed sleep has to be right in both directions: it must return as soon as the condition holds (that is what stops the guessing),
 * and it must still fail when the thing never happens - a poll with no bound turns "the notification is missing" into a hung suite.
 */
describe('waitFor', () => {
  it('returns the first truthy answer, and does not wait for the timeout', async () => {
    let calls = 0;
    const started = Date.now();
    const answer = await waitFor(() => (++calls === 3 ? 'ready' : null), { what: 'the third call', timeoutMs: 5000, intervalMs: 5 });
    expect(answer).toBe('ready');
    expect(calls).toBe(3);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('fails, naming what it waited for, when the condition never holds', async () => {
    await expect(waitFor(() => null, { what: 'the bell to show a support session', timeoutMs: 60, intervalMs: 10 }))
      .rejects.toThrow(/the bell to show a support session/);
  });

  it('names the time it waited, so a real failure can be told from a slow machine', async () => {
    await expect(waitFor(() => false, { what: 'the e-mail to be written', timeoutMs: 40, intervalMs: 10 })).rejects.toThrow(/Waited \d+ms for the e-mail/);
  });
});
