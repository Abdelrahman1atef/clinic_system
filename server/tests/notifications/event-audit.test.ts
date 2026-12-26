import { readdirSync, readFileSync } from 'fs';
import { join, resolve } from 'path';

/**
 * 079 WP-14 T092-05 (NOTIFY-01..03): the document and the tree cannot disagree about which events create a notification.
 *
 * The check is a scan rather than a list: every call in `src` that creates a notification is found, and the files it comes from are compared with the table in
 * the WP-14 specification in both directions. A file that starts notifying and is not named there fails; a row whose file no longer notifies fails too, so the
 * table cannot quietly become a description of a tree that has moved on.
 */
const SRC = resolve(__dirname, '..', '..', 'src');
const SPEC = join(resolve(__dirname, '..', '..', '..'), 'specs', '079-hybrid-local-first', 'work-packages', 'wp-14', 'spec.md');

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });

/** The calls that create a notification. The definitions themselves live in the notification service and are not a source. */
const CREATOR = /notificationService\.(?:createForUsers|createForActiveUsersWithin|createWithin)\(/;

const notifyingFiles = (): string[] =>
  sourceFiles(SRC)
    .filter((file) => !file.includes(join('modules', 'notification', 'notification.service.ts')))
    .filter((file) => CREATOR.test(readFileSync(file, 'utf8')))
    .map((file) => file.slice(SRC.length + 1).split('\\').join('/'))
    .sort();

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
    // The scan has to have read something: a moved directory or a broken pattern would otherwise report agreement with an empty list.
    const found = notifyingFiles();
    expect(found.length).toBeGreaterThanOrEqual(10);
    expect(documentedFiles().length).toBeGreaterThanOrEqual(10);
  });

  it('names every file that creates a notification, and only files that still do', () => {
    expect({ missingFromTheDocument: notifyingFiles().filter((file) => !documentedFiles().includes(file)) }).toEqual({ missingFromTheDocument: [] });
    expect({ namedButSilent: documentedFiles().filter((file) => !notifyingFiles().includes(file)) }).toEqual({ namedButSilent: [] });
  });
});
