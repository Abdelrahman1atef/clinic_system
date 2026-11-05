/**
 * 027 (FR-043, MVP v1.22 §25 P3): master-key rotation. Re-wraps every stored data key (clinic channel credentials,
 * administrators' authenticator secrets and — audit 2026-10-19, A11a-5 — clinic staff authenticator secrets and saved
 * card tokens, which were left under the old key and failed once it was dropped) under the CURRENT master key (`PLATFORM_MASTER_KEY_ID`) without touching a
 * ciphertext. Run after adding the new key to the key file and pointing `PLATFORM_MASTER_KEY_ID` at it; the old key can be
 * dropped from the file once `--check` reports nothing left under it. Compiled as `dist/cli/rewrap-secrets.js`.
 *
 *   (no flag)  re-wrap everything not already under the current key
 *   --check    only list the key ids still in use
 */
import prisma from '../config/db';
import redis from '../config/redis';
import { assertKeysResolvable, isSecretBox, rewrap, type SecretBox } from '../shared/secret-box';
import { env } from '../config/env';
import * as channelRepository from '../modules/channel/channel.repository';
import * as adminRepository from '../modules/platform-admin/platform-admin.repository';
import * as identityRepository from '../modules/identity/identity.repository';
import * as billingRepository from '../modules/platform-billing/platform-billing.repository';
import * as einvoiceRepository from '../modules/clinic-einvoice/clinic-einvoice.repository';

type Kind = 'channel' | 'admin' | 'user' | 'card' | 'einvoice';

/** A card token is stored as the JSON text of its box. */
const parsedBox = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const boxesOf = async (): Promise<Array<{ kind: Kind; id: string; box: SecretBox }>> => {
  const out: Array<{ kind: Kind; id: string; box: SecretBox }> = [];
  for (const r of await channelRepository.findAllSealed()) if (isSecretBox(r.credentials)) out.push({ kind: 'channel', id: r.id, box: r.credentials });
  for (const r of await adminRepository.findAllSealed()) if (isSecretBox(r.totp_secret)) out.push({ kind: 'admin', id: r.id, box: r.totp_secret });
  for (const r of await identityRepository.findAllSealedFactors()) if (isSecretBox(r.totp_secret)) out.push({ kind: 'user', id: r.id, box: r.totp_secret });
  for (const r of await billingRepository.findAllSealedCards()) {
    const box = parsedBox(r.token_sealed);
    if (isSecretBox(box)) out.push({ kind: 'card', id: r.id, box });
  }
  // 063 (review finding): a clinic's e-invoicing signing key and ZATCA secrets are sealed under the master key too; the id carries the column (`<unit>|<column>`).
  for (const r of await einvoiceRepository.findAllSealed()) {
    for (const column of einvoiceRepository.SEALED_UNIT_COLUMNS) {
      const box = r[column];
      if (isSecretBox(box)) out.push({ kind: 'einvoice', id: `${r.id}|${column}`, box });
    }
  }
  return out;
};

/** The key ids stored in the database, with how many boxes use each. */
export const storedKeyIds = async (): Promise<Record<string, number>> => {
  const counts: Record<string, number> = {};
  for (const { box } of await boxesOf()) counts[box.kid] = (counts[box.kid] ?? 0) + 1;
  return counts;
};

/** Start-up check (production refuses to boot when a stored box names a key the key file does not hold). */
export const assertStoredKeysResolvable = async (): Promise<void> => assertKeysResolvable(Object.keys(await storedKeyIds()));

/** The core of the command — no process I/O, so it is directly testable. */
export const runRewrap = async (): Promise<{ rewrapped: number; unchanged: number }> => {
  let rewrapped = 0;
  let unchanged = 0;
  for (const { kind, id, box } of await boxesOf()) {
    if (box.kid === env.PLATFORM_MASTER_KEY_ID) {
      unchanged += 1;
      continue;
    }
    const next = rewrap(box) as unknown as import('@prisma/client').Prisma.InputJsonValue;
    if (kind === 'channel') await channelRepository.saveSealed(id, next);
    else if (kind === 'admin') await adminRepository.saveSealed(id, next);
    else if (kind === 'user') await identityRepository.saveSealedFactor(id, next);
    else if (kind === 'einvoice') {
      const [unitId, column] = id.split('|') as [string, einvoiceRepository.SealedUnitColumn];
      await einvoiceRepository.saveSealed(unitId, column, next);
    } else await billingRepository.saveSealedCard(id, JSON.stringify(next));
    rewrapped += 1;
  }
  return { rewrapped, unchanged };
};

const main = async () => {
  try {
    if (process.argv.includes('--check')) {
      console.log(JSON.stringify(await storedKeyIds()));
      return;
    }
    const result = await runRewrap();
    console.log(`re-wrapped ${result.rewrapped} secret(s) under ${env.PLATFORM_MASTER_KEY_ID}; ${result.unchanged} already current`);
  } catch (err) {
    console.error(`rewrap failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
};

if (require.main === module) {
  void main().finally(async () => {
    await prisma.$disconnect();
    redis.disconnect();
  });
}
