import * as fs from 'fs';
import * as path from 'path';
import * as service from '../../src/modules/device/device.service';

const repositoryRoot = path.resolve(__dirname, '../../..');
const literalDuration = /\b(\d+)[ \t]*-?[ \t]*minutes?\b/gi;
const arabicDuration = /(\d+)[ \t]*دقيقة/gu;

const readRepoFile = (relativePath: string): string => fs.readFileSync(path.join(repositoryRoot, relativePath), 'utf8');

const minuteMentions = (text: string): number[] => [
  ...Array.from(text.matchAll(literalDuration), (match) => Number(match[1])),
  ...Array.from(text.matchAll(arabicDuration), (match) => Number(match[1])),
];

const pairingLifetimeStrings = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(pairingLifetimeStrings);
  if (!value || typeof value !== 'object') return [];

  return Object.entries(value).flatMap(([key, child]) => {
    const own = (key === 'pairing_no_code' || key === 'pairing_once') && typeof child === 'string' ? [child] : [];
    return [...own, ...pairingLifetimeStrings(child)];
  });
};

describe('pairing-code lifetime copy', () => {
  const configuredMinutes = service.CODE_TTL_MS / 60_000;

  it('keeps every literal pairing duration in code, installer and docs aligned with the service TTL', () => {
    expect(Number.isSafeInteger(configuredMinutes)).toBe(true);

    const staticCopyPaths = [
      'client/src/api/devices.ts',
      'client/src/components/PairingCard.tsx',
      'client/src/test/components/PairingCard.test.tsx',
      'server/src/modules/device/device.service.ts',
      'server/src/shared/tenant-tables.ts',
      'server/tests/devices/pairing.test.ts',
      'desktop/installer/installer.nsh',
      'desktop/installer/setup-messages.nsh',
      'docs/operations/multi-device-proof.md',
      'specs/079-hybrid-local-first/work-packages/wp-25/tasks.md',
    ];

    // PR #1246 also owns desktop/installer/join-host.ps1 (checked 2027-01-02). It is deliberately held out
    // until that PR merges; add it to this scan when its two lifetime messages join this PR.
    const mentions = staticCopyPaths.flatMap((relativePath) => minuteMentions(readRepoFile(relativePath)));
    expect(mentions.length).toBeGreaterThan(0);
    expect(mentions.every((minutes) => minutes === configuredMinutes)).toBe(true);

    const progressRegisterPairingLines = readRepoFile('specs/079-hybrid-local-first/progress-register.md')
      .split(/\r?\n/)
      .filter((line) => /pairing code/i.test(line));
    const progressRegisterMentions = progressRegisterPairingLines.flatMap(minuteMentions);
    expect(progressRegisterMentions.length).toBeGreaterThan(0);
    expect(progressRegisterMentions.every((minutes) => minutes === configuredMinutes)).toBe(true);

    for (const locale of ['en', 'ar']) {
      const json = JSON.parse(readRepoFile(`client/public/locales/${locale}/translation.json`)) as unknown;
      const strings = pairingLifetimeStrings(json);
      expect(strings).toHaveLength(2);
      for (const copy of strings) {
        expect(minuteMentions(copy)).toEqual([configuredMinutes]);
      }
    }
  });
});
