import fs from 'fs';
import os from 'os';
import path from 'path';
import { LocalFileStorage, keyBelongsTo } from '../../src/shared/storage';

/** Finish plan B3 (audit C1-11): a storage read made for one organisation opens only keys under that organisation's own prefixes. */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'org-prefix-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('keyBelongsTo', () => {
  it('accepts the three layouts of the organisation and nothing of another', () => {
    expect(keyBelongsTo('org-1/patient/2026/doc.pdf', 'org-1')).toBe(true);
    expect(keyBelongsTo('images/org-1/logo/x.png', 'org-1')).toBe(true);
    expect(keyBelongsTo('exports/org-1/e.tar.gz', 'org-1')).toBe(true);
    expect(keyBelongsTo('org-2/patient/2026/doc.pdf', 'org-1')).toBe(false);
    expect(keyBelongsTo('images/org-2/logo/x.png', 'org-1')).toBe(false);
    expect(keyBelongsTo('org-10/x.pdf', 'org-1')).toBe(false); // a prefix of the name is not the organisation
    expect(keyBelongsTo('org-1/../org-2/doc.pdf', 'org-1')).toBe(false);
    expect(keyBelongsTo('org-1/x.pdf', '')).toBe(false);
  });
});

/** Closes a stream and waits until it is closed (a destroy that is still opening would otherwise outlive the folder). */
const close = (stream?: { once(event: 'close', fn: () => void): unknown; destroy(): unknown; destroyed: boolean }) =>
  new Promise<void>((resolve) => {
    if (!stream || stream.destroyed) return resolve();
    stream.once('close', () => resolve());
    stream.destroy();
  });

describe('storage().open with an organisation', () => {
  it('opens its own key, and answers null for another clinic’s key as for a missing file', async () => {
    const local = new LocalFileStorage(path.join(tmp, 'store'));
    await local.put('org-1/p/2026/a.pdf', Buffer.from('one'), 'application/pdf');
    await local.put('org-2/p/2026/b.pdf', Buffer.from('two'), 'application/pdf');
    // The opened streams are closed here: left open, `afterAll` removes the folder while they are still opening and Node (24) ends the process on the
    // unhandled ENOENT 'error' event (found by the Phase 6 retest).
    const own = await local.open('org-1/p/2026/a.pdf', { organizationId: 'org-1' });
    expect(own).not.toBeNull();
    await close(own?.stream);
    expect(await local.open('org-2/p/2026/b.pdf', { organizationId: 'org-1' })).toBeNull();
    const withoutOrganisation = await local.open('org-2/p/2026/b.pdf'); // without an organisation nothing changes (jobs, the CLI)
    expect(withoutOrganisation).not.toBeNull();
    await close(withoutOrganisation?.stream);
  });
});
