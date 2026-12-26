import { readdirSync, readFileSync } from 'fs';
import { join, resolve } from 'path';

/**
 * 079 WP-14 T092-05 (NOTIFY-01..03): the document and the tree cannot disagree about which events create a notification.
 *
 * The check is a scan rather than a list: every call in `src` that creates a notification is found, and the files it comes from are compared with the table in
 * the WP-14 specification in both directions. A file that starts notifying and is not named there fails; a row whose file no longer notifies fails too, so the
 * table cannot quietly become a description of a tree that has moved on.
 *
 * The scan follows the import, not the spelling of the call. A creator reached through `notificationService.createForUsers(...)`, one imported by name
 * (`createForUsers(...)`, `createForLockedUser(...)`), one reached through a namespace import, and a file that writes notification rows through the repository
 * are all the same act and all count. Matching only `notificationService.<method>(` was the defect: it read ten of the tree's thirteen creators and reported
 * agreement, because a scan that cannot see a file agrees with any table that does not name it.
 */
const SRC = resolve(__dirname, '..', '..', 'src');
const SPEC = join(resolve(__dirname, '..', '..', '..'), 'specs', '079-hybrid-local-first', 'work-packages', 'wp-14', 'spec.md');
const SERVICE = join(SRC, 'modules', 'notification', 'notification.service.ts');

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });

/** The creators the notification service exports. Read from the service so a new one is a creator the moment it exists, not when this file is edited. */
const creatorNames = (): string[] => [...readFileSync(SERVICE, 'utf8').matchAll(/^export const (create[A-Za-z]*)\b/gm)].map((match) => match[1]);

/**
 * Which creators a file calls, given the names the service exports. A creator counts when the file imported it from the notification service and calls it, so
 * another module's own `createWithin` is not a notification and is not counted.
 */
const creatorCalls = (text: string, creators: readonly string[]): string[] => {
  const found = new Set<string>();
  for (const match of text.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"]([^'"]*notification\.service)['"]/g))
    for (const raw of match[1].split(',')) {
      const name = raw.trim().split(/\s+as\s+/).pop()?.trim();
      if (name && creators.includes(name) && new RegExp(`\\b${name}\\s*\\(`).test(text)) found.add(name);
    }
  for (const match of text.matchAll(/import\s+\*\s+as\s+(\w+)\s+from\s+['"]([^'"]*notification\.service)['"]/g))
    for (const name of creators) if (new RegExp(`\\b${match[1]}\\.${name}\\s*\\(`).test(text)) found.add(`${match[1]}.${name}`);
  if (/\bnotificationRepository\.createMany\s*\(/.test(text)) found.add('notificationRepository.createMany');
  return [...found];
};

const notifyingFiles = (): string[] => {
  const creators = creatorNames();
  return sourceFiles(SRC)
    .filter((file) => file !== SERVICE)
    .filter((file) => creatorCalls(readFileSync(file, 'utf8'), creators).length > 0)
    .map((file) => file.slice(SRC.length + 1).split('\\').join('/'))
    .sort();
};

/** The table's first column, from the section that holds it. */
const documentedFiles = (): string[] => {
  const text = readFileSync(SPEC, 'utf8');
  const start = text.indexOf('### 2.1 Every event that creates a notification');
  expect(start).toBeGreaterThan(-1);
  const section = text.slice(start, text.indexOf('## 3. Findings', start));
  return [...section.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1]).sort();
};

describe('every event that creates a notification is named in the WP-14 specification (T092-05)', () => {
  it('finds the tree before it compares it, so an empty scan cannot pass', () => {
    // The scan has to have read something: a moved directory or a broken pattern would otherwise report agreement with an empty list. Thirteen is the count
    // the tree has; the floor is what a narrower scan - the one that read ten - could not reach.
    const found = notifyingFiles();
    expect(found.length).toBeGreaterThanOrEqual(13);
    expect(documentedFiles().length).toBeGreaterThanOrEqual(13);
    expect(creatorNames().length).toBeGreaterThanOrEqual(4);
  });

  it('names every file that creates a notification, and only files that still do', () => {
    expect({ missingFromTheDocument: notifyingFiles().filter((file) => !documentedFiles().includes(file)) }).toEqual({ missingFromTheDocument: [] });
    expect({ namedButSilent: documentedFiles().filter((file) => !notifyingFiles().includes(file)) }).toEqual({ namedButSilent: [] });
  });

  // The four shapes the scan has to see. Each fixture is the shape that made a real file invisible: the direct import (`notification.activity.ts`,
  // `invoice.discount-notice.ts`, `staff-chat.service.ts`), and the repository write with no receiver at all.
  it('counts a creator imported by name, and does not count another module\'s function of the same name', () => {
    const creators = creatorNames();
    expect(creatorCalls("import { createForUsers, patientNames } from './notification.service';\nawait createForUsers(to, {});", creators)).toEqual(['createForUsers']);
    expect(creatorCalls("import { createForLockedUser } from '../notification/notification.service';\nawait createForLockedUser(tx, id, {});", creators)).toEqual([
      'createForLockedUser',
    ]);
    expect(creatorCalls("import * as notificationService from '../notification/notification.service';\nnotificationService.createForActiveUsersWithin(tx, ids, {});", creators)).toEqual([
      'notificationService.createForActiveUsersWithin',
    ]);
    expect(creatorCalls("import { createWithin } from './appointment.repository';\nconst row = await createWithin(db, data);", creators)).toEqual([]);
    expect(creatorCalls('await notificationRepository.createMany(notificationRows(rows));', creators)).toEqual(['notificationRepository.createMany']);
  });
});
