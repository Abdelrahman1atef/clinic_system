import fs from 'fs';
import os from 'os';
import path from 'path';

import { renderRecord, summarise, writeRecord, type Build } from './record';
import { row, rowsToRun } from './rows';

/**
 * 079 (WP-21, T042/T043): the record's own cases.
 *
 * These need no database and no provider: they hold what a row may say and what a record must carry, which is the half of the harness that decides whether
 * the other half's output can be quoted. The scenarios themselves are driven in `t042-t043.test.ts`, against a real database.
 */

const build: Build = { version: '0.1.0', commit: '510a8c6a336a21e4b7d72e2b534679b562e0f18c', database: 'clinic_test at 20261226050000_external_operations' };

describe('a qualification row says only what the run observed', () => {
  it('has three states, and a fourth is refused', () => {
    expect(() => row({ id: 'T042-X', task: 'T042', qualifies: 'x', state: 'skipped' as never, ran: 'nothing', saw: 'nothing' }))
      .toThrow(/three states/);
  });

  it('cannot say passed while its evidence is a statement of need', () => {
    // The one mistake a record like this must not make: `passed` beside "needs a real provider". The constructor refuses it, so it cannot be built and
    // therefore cannot be written.
    expect(() => row({ id: 'T042-P1', task: 'T042', qualifies: 'x', state: 'passed', ran: 'nothing', saw: 'needs the provider' }))
      .toThrow(/statement of need/);
  });

  it('accepts a pass that rests on what it saw', () => {
    const one = row({ id: 'T042-W1', task: 'T042', qualifies: 'x', state: 'passed', ran: 'receive(payload) twice', saw: 'one operation, one event, one message row' });
    expect(one.state).toBe('passed');
    expect(one.needs).toBeNull();
  });

  it('a blocked row must say what it needs, and a row that ran must not carry one', () => {
    expect(() => row({ id: 'T042-P1', task: 'T042', qualifies: 'x', state: 'blocked', ran: 'nothing', saw: 'needs something' }))
      .toThrow(/does not say what it needs/);
    expect(() => row({ id: 'T042-W1', task: 'T042', qualifies: 'x', state: 'passed', ran: 'receive()', saw: 'one event', needs: 'a provider' }))
      .toThrow(/has no unmet requirement/);
  });
});

describe('the rows before the run', () => {
  it('lists every row the two tasks name, all blocked until something drives them', () => {
    const rows = rowsToRun();
    expect(rows.map((one) => one.id)).toEqual([
      'T042-W1', 'T042-W2', 'T042-W3', 'T042-C1', 'T042-C2', 'T042-P1',
      'T043-E1', 'T043-E2', 'T043-E3', 'T043-R1', 'T043-P1',
    ]);
    // Nothing is passed before it has run: a suite that dies half way writes a record of what is outstanding rather than an empty page.
    expect(rows.filter((one) => one.state !== 'blocked')).toEqual([]);
    expect(rows.every((one) => (one.needs ?? '') !== '')).toBe(true);
  });

  it('names the provider for the rows that need a real one, so the day it exists the row is a run', () => {
    const rows = rowsToRun();
    expect(rows.find((one) => one.id === 'T042-P1')?.needs).toContain('WhatsApp');
    expect(rows.find((one) => one.id === 'T043-P1')?.needs).toContain('ZATCA');
  });
});

describe('the record', () => {
  const rows = [
    row({ id: 'T042-W1', task: 'T042', qualifies: 'a webhook delivered twice reconciles once', state: 'passed', ran: 'receive(payload) twice', saw: 'one operation, one event' }),
    row({ id: 'T042-C1', task: 'T042', qualifies: 'a consent that expires refuses the send', state: 'failed', ran: 'send() after expiry', saw: 'HTTP 409 errors.consent_expired, and one queue entry left behind' }),
    row({ id: 'T043-E1', task: 'T043', qualifies: 'a regulatory refusal produces no document', state: 'blocked', needs: "ZATCA's sandbox", ran: 'nothing', saw: 'needs the authority' }),
  ];

  it('counts each state, and never counts a blocked row as a pass', () => {
    expect(summarise(rows)).toEqual({ passed: 1, failed: 1, blocked: 1 });
  });

  it('carries the build it belongs to', () => {
    const text = renderRecord({ build, rows, ranAt: '2026-12-29T04:00:00Z', ranBy: 'ci' });
    expect(text).toContain('| Version | 0.1.0 |');
    expect(text).toContain('| Commit | 510a8c6a336a21e4b7d72e2b534679b562e0f18c |');
    expect(text).toContain('| Database | clinic_test at 20261226050000_external_operations |');
  });

  it('writes each row under its own task, with what it ran and what it saw', () => {
    const text = renderRecord({ build, rows, ranAt: '2026-12-29T04:00:00Z', ranBy: 'ci' });
    expect(text.indexOf('## T042')).toBeLessThan(text.indexOf('T042-C1'));
    expect(text.indexOf('T043-E1')).toBeGreaterThan(text.indexOf('## T043'));
    expect(text).toContain('| T042-C1 | a consent that expires refuses the send | **failed** | send() after expiry | HTTP 409 errors.consent_expired, and one queue entry left behind | - |');
    expect(text).toContain("| T043-E1 | a regulatory refusal produces no document | **blocked** | nothing | needs the authority | ZATCA's sandbox |");
  });

  it('says a blocked row is not a pass, and counts what is outstanding', () => {
    const text = renderRecord({ build, rows, ranAt: '2026-12-29T04:00:00Z', ranBy: 'ci' });
    expect(text).toContain('A blocked row was not run and says what it needs; it is never counted as passed.');
    expect(text).toContain('Passed 1, failed 1, blocked 1.');
  });

  it('keeps a sentence whole: a pipe or a newline in it does not split the table', () => {
    const one = row({ id: 'T042-W1', task: 'T042', qualifies: 'a|b', state: 'failed', ran: 'x', saw: 'line one\nline two | three' });
    const text = renderRecord({ build, rows: [one], ranAt: '2026-12-29T04:00:00Z', ranBy: 'ci' });
    expect(text).toContain('line one line two \\| three');
  });

  describe('the shapes the writer refuses to carry, one case each', () => {
    /** The message a refusal carries, or a failure that says the record rendered when it should not have. */
    const refusal = (run: () => string): string => {
      try {
        run();
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
      throw new Error('the record rendered: it should have been refused');
    };
    const render = (one: ReturnType<typeof row>, database: string = build.database): string =>
      renderRecord({ build: { ...build, database }, rows: [one], ranAt: '2026-12-29T04:00:00Z', ranBy: 'ci' });

    it('a URL that carries a username and a password, in the database header', () => {
      // The failure this rule exists for: the header was once filled from `TEST_DATABASE_URL`, which in CI holds the owner password.
      const message = refusal(() => render(rows[0], 'postgresql://postgres:clinic_ci_owner_password@127.0.0.1:5434/clinic_test'));
      expect(message).toContain('build.database: a URL that carries a username and a password');
      expect(message).not.toContain('clinic_ci_owner_password');
    });

    it('an assignment to something named like a credential', () => {
      const one = row({ id: 'T042-W2', task: 'T042', qualifies: 'x', state: 'failed', ran: 'x', saw: 'the provider answered api_key=sk-live-1234567890' });
      const message = refusal(() => render(one));
      expect(message).toContain('T042-W2.saw: an assignment to something named like a credential');
      expect(message).not.toContain('sk-live-1234567890');
    });

    it('a bearer token', () => {
      const one = row({ id: 'T042-W1', task: 'T042', qualifies: 'x', state: 'failed', ran: 'curl -H "Authorization: Bearer abcdefghijklmnop"', saw: 'HTTP 401' });
      const message = refusal(() => render(one));
      expect(message).toContain('T042-W1.ran: a bearer token');
      expect(message).not.toContain('abcdefghijklmnop');
    });

    it('a JSON web token', () => {
      const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk';
      const one = row({ id: 'T042-C2', task: 'T042', qualifies: 'x', state: 'failed', ran: 'POST /api/v1/webhooks/whatsapp', saw: `the callback carried ${jwt}` });
      const message = refusal(() => render(one));
      expect(message).toContain('T042-C2.saw: a JSON web token');
      expect(message).not.toContain(jwt);
    });

    it('a private key block, in the evidence about signing', () => {
      // The one that matters most for T043: the e-invoice signature step is where a private key would come back out of a tool and into a sentence.
      const body = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7';
      const one = row({
        id: 'T043-E2',
        task: 'T043',
        qualifies: 'a signed invoice carries a signature the authority accepts',
        state: 'failed',
        ran: 'sign(invoice) with the e-invoice key',
        saw: `the signer printed -----BEGIN RSA PRIVATE KEY----- ${body} -----END RSA PRIVATE KEY-----`,
      });
      const message = refusal(() => render(one));
      expect(message).toContain('T043-E2.saw: a private key block');
      expect(message).not.toContain(body);
    });

    it('does not detect an unnamed value in prose, which is the boundary the comments state', () => {
      // Stated as a case so nobody reads the check as more than it is: a key body with no armour and nothing naming it is a value in a sentence, and this
      // writer does not look for meaning. If that changes, this case is where the change is recorded.
      const body = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7';
      const one = row({ id: 'T042-W1', task: 'T042', qualifies: 'x', state: 'failed', ran: 'x', saw: `the signer answered with ${body}` });
      expect(render(one)).toContain(body);
    });
  });

  it('is written where it was told, and is the same text that was rendered', () => {
    const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qualification-')), 'record.md');
    const written = writeRecord({ build, rows, ranAt: '2026-12-29T04:00:00Z', ranBy: 'ci' }, target);
    expect(written).toBe(target);
    expect(fs.readFileSync(target, 'utf8')).toBe(renderRecord({ build, rows, ranAt: '2026-12-29T04:00:00Z', ranBy: 'ci' }));
  });

  it('leaves no directory behind when the record is refused', () => {
    // The directory used to be made before the record was rendered, so a refusal - which is the path that must be cleanest - left an empty folder at the
    // path somebody chose. Rendered first now, and this is the case that says so.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qualification-refused-'));
    const target = path.join(root, 'not-created', 'record.md');
    const withUrl = { ...build, database: 'postgresql://postgres:clinic_ci_owner_password@127.0.0.1:5434/clinic_test' };
    expect(() => writeRecord({ build: withUrl, rows, ranAt: '2026-12-29T04:00:00Z', ranBy: 'ci' }, target)).toThrow(/build\.database/);
    expect(fs.existsSync(path.join(root, 'not-created'))).toBe(false);
    fs.rmSync(root, { recursive: true, force: true });
  });
});
