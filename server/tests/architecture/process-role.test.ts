import fs from 'fs';
import path from 'path';

/**
 * D3 P3: in server.ts every worker and scheduler starts only inside a `runsWorkers` block and the HTTP listener only inside `runsApi`,
 * so an `api` process starts no job and a `worker` process binds no port. (Run twice, every scheduled job would fire twice.)
 */
const source = fs.readFileSync(path.resolve(__dirname, '../../src/server.ts'), 'utf8');
const start = source.indexOf('const startServer = async');
const body = source.slice(start, source.indexOf('// Entry-point guard'));

/** Every block that starts with `guard` (the guard may appear several times), each up to its closing brace at the same indentation. */
const blockList = (guard: string): string[] => {
  const out: string[] = [];
  let from = 0;
  for (;;) {
    const at = body.indexOf(guard, from);
    if (at < 0) return out;
    const end = body.indexOf('\n    }', at);
    out.push(body.slice(at, end));
    from = end;
  }
};
const blocksOf = (guard: string): string => blockList(guard).join('\n');
const without = (guard: string): string => blockList(guard).reduce((text, block) => text.replace(block, ''), body);

/**
 * 079 (WP-02 T018): each scheduler is started inside the ownership block of the responsibility that owns it. This table
 * is the mapping - a scheduler gated on the wrong responsibility, or written straight into `startServer`, fails here.
 */
const SCHEDULED: Array<[string, string]> = [
  ['accounting', 'startAccountingJobs('],
  ['audit', 'startAuditWorker('],
  ['billing', 'startBillingJobs('],
  ['messages', 'startMessageWorker('],
  ['communication', 'startCommunicationJobs('],
  ['usage', 'startUsageJobs('],
  ['trials', 'startTrialJobs('],
  ['tenant-lifecycle', 'startLifecycleJobs('],
  ['subscription-billing', 'startSubscriptionBillingJobs('],
  ['einvoices', 'startEInvoiceJobs('],
  ['campaigns', 'startCampaignJobs('],
  ['patient-imports', 'startPatientImportJobs('],
];

/** Every `if (owns('<responsibility>')) {` block in the start-up body, each up to its closing brace at that indent. */
const ownershipBlocks = (): Array<{ responsibility: string; text: string }> => {
  const out: Array<{ responsibility: string; text: string }> = [];
  const pattern = /if \(owns\('([a-z-]+)'\)\) \{/g;
  for (;;) {
    const match = pattern.exec(body);
    if (!match) return out;
    const end = body.indexOf('\n    }', match.index);
    out.push({ responsibility: match[1], text: body.slice(match.index, end) });
  }
};

describe('server.ts process roles', () => {
  it('starts each scheduler inside the ownership block of its own responsibility, and no other', () => {
    const blocks = ownershipBlocks();
    expect(blocks.map((block) => block.responsibility).sort()).toEqual(SCHEDULED.map(([responsibility]) => responsibility).sort());
    for (const [responsibility, call] of SCHEDULED) {
      // Inside its own responsibility's block...
      expect(blocks.find((block) => block.responsibility === responsibility)?.text).toContain(call);
      // ...and not inside any other one, which is what a copy-pasted block would do.
      for (const other of blocks.filter((block) => block.responsibility !== responsibility)) {
        expect(other.text).not.toContain(call);
      }
    }
    // And never outside every ownership block: a scheduler written straight into startServer passes the two checks above
    // by not being in any block at all.
    const outside = blocks.reduce((text, block) => text.replace(block.text, ''), body);
    for (const [, call] of SCHEDULED) expect(outside).not.toContain(call);
  });

  it('keeps the start-up chores that touch every organisation inside a runsWorkers block', () => {
    expect(blocksOf('if (runsWorkers(env.PROCESS_ROLE)) {')).toContain('provisionAllOrganizations(');
  });

  it('binds the HTTP port only inside a runsApi block', () => {
    const inside = blocksOf('if (runsApi(env.PROCESS_ROLE)) {');
    expect(inside).toContain('app.listen(');
    expect(without('if (runsApi(env.PROCESS_ROLE)) {')).not.toContain('app.listen(');
  });

  it('keeps the key check for every role, and no longer gates start-up on Redis (079 #269)', () => {
    // The API opens sealed secrets too, so the key check stays outside both role blocks.
    expect(body).toContain('assertStoredKeysResolvable()');
    // The queue lives in the database in the local profile, so a process has to start without Redis. The unconditional `redisClient.ping()` stopped a clinic
    // install from starting when the database was fine and only the cache was missing - the opposite of what that profile is for - and `checkEvictionPolicy`,
    // advice about a service the queue no longer needs, went with it. Both come back together if the local profile ever requires Redis again; the function and
    // its own cases stay in `tests/config/redis-options.test.ts`.
    //
    // These two read source text instead of starting the process, which is a compromise rather than a preference: `server.ts` cannot be booted in a test yet, and
    // #270/#272 - the cache and lock call sites that still read Redis - are what make a real start-up test possible. Both are written so a comment cannot trip
    // them: the import form for `checkEvictionPolicy`, because a call-shaped assertion was proven useless by a comment that merely mentioned the call, and a
    // line-anchored form for the ping, since the client itself is still imported and quit on shutdown.
    // The import is asserted on the whole file, not on `body`: `body` starts at `startServer`, so an import can never appear in it and a rule checked there would
    // be true no matter what the file imported.
    expect(source).not.toMatch(/^\s*import .*checkEvictionPolicy/m);
    expect(body).not.toMatch(/^\s*(?:await\s+)?redisClient\.ping\(/m);
  });
});
