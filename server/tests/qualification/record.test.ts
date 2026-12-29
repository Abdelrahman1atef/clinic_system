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

  it('refuses to carry a credential, and says which field and what shape without quoting it', () => {
    // The rule is in the writer, over every field, because the failure it prevents happened once already: the database header was filled from
    // `TEST_DATABASE_URL`, which in CI holds the owner password.
    const withUrl = { ...build, database: 'postgresql://postgres:clinic_ci_owner_password@127.0.0.1:5434/clinic_test' };
    expect(() => renderRecord({ build: withUrl, rows, ranAt: '2026-12-29T04:00:00Z', ranBy: 'ci' })).toThrow(/build\.database: a URL that carries a username and a password/);
    // The message must not repeat the value: an error that quotes the credential is the same disclosure in a log.
    try {
      renderRecord({ build: withUrl, rows, ranAt: '2026-12-29T04:00:00Z', ranBy: 'ci' });
    } catch (error) {
      expect(String(error)).not.toContain('clinic_ci_owner_password');
    }
    const inRow = row({ id: 'T042-W1', task: 'T042', qualifies: 'x', state: 'failed', ran: 'curl -H "Authorization: Bearer abcdefghijklmnop"', saw: 'HTTP 401' });
    expect(() => renderRecord({ build, rows: [inRow], ranAt: '2026-12-29T04:00:00Z', ranBy: 'ci' })).toThrow(/T042-W1\.ran: a bearer token/);
    const token = row({ id: 'T042-W2', task: 'T042', qualifies: 'x', state: 'failed', ran: 'x', saw: 'the reply was api_key=sk-live-1234567890' });
    expect(() => renderRecord({ build, rows: [token], ranAt: '2026-12-29T04:00:00Z', ranBy: 'ci' })).toThrow(/credential/);
    // And a record with none of those shapes renders: the rule is about secrets, not about words that look like them in a sentence.
    expect(renderRecord({ build, rows, ranAt: '2026-12-29T04:00:00Z', ranBy: 'ci' })).toContain('| Database | clinic_test at 20261226050000_external_operations |');
  });

  it('is written where it was told, and is the same text that was rendered', () => {
    const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qualification-')), 'record.md');
    const written = writeRecord({ build, rows, ranAt: '2026-12-29T04:00:00Z', ranBy: 'ci' }, target);
    expect(written).toBe(target);
    expect(fs.readFileSync(target, 'utf8')).toBe(renderRecord({ build, rows, ranAt: '2026-12-29T04:00:00Z', ranBy: 'ci' }));
  });
});
