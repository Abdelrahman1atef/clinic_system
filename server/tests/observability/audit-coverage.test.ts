import fs from 'fs';
import path from 'path';

/**
 * 029 US1 (FR-001, SC-006): the gap audit in `docs/operations/logging.md` accounts for every item of the playbook's
 * production-readiness checklist (§7) — each section's items, in order, with a status, a decision and an outcome —
 * plus the final acceptance test.
 */
const root = path.resolve(__dirname, '../../..');
const playbook = fs.readFileSync(path.join(root, 'docs/production_logging_playbook_extracted.md'), 'utf8');
const runbook = fs.readFileSync(path.join(root, 'docs/operations/logging.md'), 'utf8');

/** Playbook section heading → the appendix's item prefix. */
const SECTIONS: Record<string, string> = { Structure: 'S', Levels: 'L', Coverage: 'C', Safety: 'F', Centralization: 'Z', Operations: 'O' };
const STATUSES = ['**Met**', '**Partly**', '**Missing**', '**N/A**'];

const checklistCounts = (): Record<string, number> => {
  const section = playbook.split(/^## 7\. /m)[1].split(/^## 8\. /m)[0];
  const counts: Record<string, number> = {};
  for (const block of section.split(/^### /m).slice(1)) {
    const [heading, ...rest] = block.split('\n');
    counts[heading.trim()] = rest.filter((line) => line.startsWith('- [ ]')).length;
  }
  return counts;
};

const appendix = runbook.split(/^## Appendix — Gap audit/m)[1] ?? '';
const rows = appendix
  .split('\n')
  .filter((line) => /^\| (?:[SLCFZO]\d+|Final) \|/.test(line))
  .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));

describe('gap audit coverage (FR-001, SC-006)', () => {
  it('reads 29 checklist items in six sections from the playbook', () => {
    const counts = checklistCounts();
    expect(Object.keys(SECTIONS).every((name) => name in counts)).toBe(true);
    expect(Object.values(counts).reduce((a, b) => a + b, 0) - (counts['Final acceptance test'] ?? 0)).toBe(29);
  });

  it.each(Object.entries(SECTIONS))('lists every %s item once, in order', (name, prefix) => {
    const expected = checklistCounts()[name];
    const ids = rows.map(([id]) => id).filter((id) => id.startsWith(prefix) && id !== 'Final');
    expect(ids).toEqual(Array.from({ length: expected }, (_, i) => `${prefix}${i + 1}`));
  });

  it('gives every item a status, evidence, a decision, a requirement and an outcome', () => {
    expect(rows.length).toBe(30);
    for (const [id, item, status, evidence, decision, requirement, outcome] of rows) {
      expect({ id, ok: item.length > 0 }).toEqual({ id, ok: true });
      expect({ id, status: STATUSES.includes(status) }).toEqual({ id, status: true });
      expect({ id, filled: [evidence, decision, requirement, outcome].every((cell) => cell && cell.length > 0) }).toEqual({ id, filled: true });
    }
  });

  it('includes the final acceptance test', () => {
    expect(rows.find(([id]) => id === 'Final')).toBeDefined();
  });

  it('maps every missing or partly met item to a requirement', () => {
    for (const [id, , status, , , requirement] of rows) {
      if (status === '**Missing**' || status === '**Partly**') expect({ id, requirement }).toEqual({ id, requirement: expect.stringMatching(/FR-\d{3}|SC-\d{3}/) });
    }
  });
});
