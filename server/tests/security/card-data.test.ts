import fs from 'fs';
import path from 'path';
import { renderSandboxPage } from '../../src/modules/billing-webhook/billing-webhook.page';
import { TEST_CARDS } from '../../src/shared/payments/sandbox';
import { redact } from '../../src/shared/redact';

/**
 * 032 SC-006 (MVP v1.27 §25 rule B4): card data never touches our servers — no column can hold a card number or
 * security code, no source file carries a card number, the gateway token is stored only sealed, the sandbox page has no
 * card field, and a card number that reaches a log line is masked.
 */
const root = path.resolve(__dirname, '../..');
const schema = fs.readFileSync(path.join(root, 'prisma/schema.prisma'), 'utf8');

const luhn = (digits: string) => {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
};

const sourceFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === 'locales' ? [] : sourceFiles(full);
    return /\.(ts|tsx|js)$/.test(entry.name) ? [full] : [];
  });

describe('card data (SC-006)', () => {
  it('has no column that could hold a card number or security code', () => {
    expect(schema).not.toMatch(/^\s+(card_number|pan|cvc|cvv|cvv2|security_code|card_no)\s/im);
    const model = /model SavedPaymentMethod \{([\s\S]*?)\n\}/.exec(schema)?.[1] ?? '';
    const fields = model.split('\n').map((line) => line.trim().split(/\s+/)[0]).filter((f) => f && !f.startsWith('@') && !f.startsWith('//'));
    expect(fields).toEqual(expect.arrayContaining(['token_sealed', 'brand', 'last4', 'exp_month', 'exp_year']));
    expect(fields).not.toContain('token');
  });

  it('carries no card number in any server source file', () => {
    const offenders: string[] = [];
    for (const file of [...sourceFiles(path.join(root, 'src')), ...sourceFiles(path.join(root, 'scripts'))]) {
      const text = fs.readFileSync(file, 'utf8');
      for (const match of text.matchAll(/(?<![\d.])\d{13,19}(?![\d.])/g)) if (luhn(match[0]) && !/^0+$/.test(match[0])) offenders.push(`${path.relative(root, file)}: ${match[0].slice(0, 4)}…`);
    }
    expect(offenders).toEqual([]);
  });

  it('offers test cards by their last four digits only, and a page without any card field', () => {
    for (const card of TEST_CARDS) expect(card.last4).toMatch(/^\d{4}$/);
    const html = renderSandboxPage({ expired: false, kind: 'payment', amount: '343.85', description: 'Clinic', cards: TEST_CARDS }, (key) => key, 'en', '/pay');
    expect(html).not.toMatch(/<input/i);
    expect(html).not.toMatch(/<script/i);
  });

  it('masks a card number that reaches a log line', () => {
    const line = redact({ message: 'charge failed for 4111111111111111', detail: { note: 'card 4111 1111 1111 1111' } }) as { message: string; detail: { note: string } };
    expect(JSON.stringify(line)).not.toContain('4111111111111111');
    expect(JSON.stringify(line)).not.toContain('4111 1111 1111 1111');
  });
});
