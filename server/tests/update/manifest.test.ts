/** 079 (WP-06 slice 1, task 1): the manifest's shape, its digest, and every "this package is wrong" refusal. */
import fs from 'fs';
import path from 'path';

import { evaluateProduct, readManifest } from '../../src/cli/update/manifest';
import { INSTALLER_BYTES, makePackage, manifestFor, OTHER_BYTES, sha256, tmpDir } from './fixtures';

describe('the update manifest (WP-06 slice 1, task 1)', () => {
  it('reads a well-formed package and hands back the installer path its digest names', () => {
    const fixture = makePackage();
    const read = readManifest(fixture.dir);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.manifest.version).toBe('0.2.0');
    expect(read.installerPath).toBe(fixture.installerPath);
  });

  it('refuses a package with no manifest at all, exit 4', () => {
    const read = readManifest(makePackage({ omitManifest: true }).dir);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe(4);
    expect(read.refusal.message).toBe('the update package has no manifest.json, so there is nothing to verify');
  });

  it('refuses a manifest that is not JSON, exit 4', () => {
    const read = readManifest(makePackage({ raw: '{ this is not json' }).dir);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe(4);
    expect(read.refusal.message).toContain('is not readable JSON');
  });

  it.each([
    ['no product', { product: undefined }, 'is not a manifest this product can read'],
    ['a version that is not one', { version: 'v0.2' }, 'version is not a version this product can read'],
    ['no schema section', { schema: undefined }, 'schema section is not one this product can read'],
    ['a schema.from that is not a list of sets', { schema: { from: ['a', 'b'], to: 'c' } }, 'schema section is not one this product can read'],
    ['no trust epoch', { trust_epoch: 0 }, 'trust epoch is not one this product can read'],
    ['no installer section', { installer: undefined }, 'installer section is not one this product can read'],
    ['a digest that is not a digest', { installer: { file: 'KelanCare-Setup-0.2.0.exe', sha256: 'nope' } }, 'installer section is not one this product can read'],
  ])('refuses a manifest with %s, exit 4', (_label, overrides, sentence) => {
    const manifest = { ...manifestFor(), ...(overrides as object) } as Record<string, unknown>;
    for (const key of Object.keys(overrides as object)) {
      if ((overrides as Record<string, unknown>)[key] === undefined) delete manifest[key];
    }
    const read = readManifest(makePackage({ raw: JSON.stringify(manifest) }).dir);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe(4);
    expect(read.refusal.message).toContain(sentence);
  });

  it('refuses a manifest that names an installer the package does not carry, exit 4', () => {
    const fixture = makePackage();
    fs.rmSync(fixture.installerPath);
    const read = readManifest(fixture.dir);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe(4);
    expect(read.refusal.message).toContain('names an installer that is not in it');
  });

  it('refuses a manifest that names a file outside the package, exit 4', () => {
    // The name comes from the manifest, so it is the attacker's to choose. In slice 2 the file it names is the one that gets executed.
    const dir = tmpDir('escape');
    fs.writeFileSync(
      path.join(dir, 'manifest.json'),
      JSON.stringify({ ...manifestFor(), installer: { file: '../../escape.exe', sha256: sha256(INSTALLER_BYTES) } }),
    );
    const read = readManifest(dir);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe(4);
    expect(read.refusal.message).toBe('the update package names an installer outside itself');
  });

  it('refuses an installer replaced after the manifest was written, exit 4 (A5)', () => {
    const fixture = makePackage();
    fs.writeFileSync(fixture.installerPath, OTHER_BYTES);
    const read = readManifest(fixture.dir);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe(4);
    expect(read.refusal.message).toBe('the installer in the update package is not the one its manifest describes');
  });

  it('reads the digest without caring about its case', () => {
    const manifest = manifestFor();
    manifest.installer.sha256 = sha256(INSTALLER_BYTES).toUpperCase();
    expect(readManifest(makePackage({ manifest }).dir).ok).toBe(true);
  });

  it('treats a well-formed manifest for another product as this installation\'s problem, not the package\'s: exit 3 (A6)', () => {
    const refusal = evaluateProduct(manifestFor({ product: 'otherclinic' }), { product: 'kelancare', version: '0.1.0' });
    expect(refusal).toEqual({ code: 3, message: 'the update package is for otherclinic 0.2.0, and this installation is kelancare 0.1.0' });
  });

  it('accepts the product check for this product', () => {
    expect(evaluateProduct(manifestFor(), { product: 'kelancare', version: '0.1.0' })).toBeNull();
  });
});
