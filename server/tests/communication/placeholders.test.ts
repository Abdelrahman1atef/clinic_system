import fixture from '../fixtures/message-placeholders-reference.json';
import {
  ALLOWED_BY_TYPE, BODY_LIMITS, COMMON, PLACEHOLDERS, SUBJECT_LIMIT, TEMPLATE_TYPES,
  bodyLimit, extractPlaceholders, formatAmount, formatDate, formatTime, invalidPlaceholders, render,
  type MessageChannelName, type MessageLanguage, type PlaceholderValues, type TemplateType,
} from '../../src/shared/message-placeholders';
import { MessageTemplateType } from '@prisma/client';

/** 023 research R2 (MVP v1.18 §13 placeholders, rules 10, 11, 19) — the client mirror runs the same fixture. */
describe('message placeholders', () => {
  it('lists the twelve §13 placeholders, the common set and each type’s allowed set', () => {
    expect(PLACEHOLDERS).toEqual(fixture.placeholders);
    expect(COMMON).toEqual(fixture.common);
    expect(ALLOWED_BY_TYPE).toEqual(fixture.allowedByType);
  });

  it('knows exactly the template types of the Prisma enum', () => {
    expect([...TEMPLATE_TYPES].sort()).toEqual(Object.values(MessageTemplateType).sort());
  });

  it('limits each channel’s body and the subject (rule 19)', () => {
    expect(BODY_LIMITS).toEqual(fixture.bodyLimit);
    for (const channel of Object.keys(fixture.bodyLimit) as MessageChannelName[]) {
      expect(bodyLimit(channel)).toBe(fixture.bodyLimit[channel]);
    }
    expect(SUBJECT_LIMIT).toBe(fixture.subjectLimit);
  });

  it.each(fixture.extract)('extractPlaceholders: $name', (c) => {
    expect(extractPlaceholders(c.body)).toEqual(c.expected);
  });

  it.each(fixture.invalid)('invalidPlaceholders: $name', (c) => {
    expect(invalidPlaceholders(c.body, c.type as TemplateType)).toEqual(c.expected);
  });

  it.each(fixture.render)('render: $name', (c) => {
    expect(render(c.text, c.values as PlaceholderValues)).toEqual(c.expected);
  });

  it.each(fixture.formatDate)('formatDate($iso, $lang)', (c) => {
    expect(formatDate(c.iso, c.lang as MessageLanguage)).toBe(c.expected);
  });

  it.each(fixture.formatTime)('formatTime($hhmm, $lang)', (c) => {
    expect(formatTime(c.hhmm, c.lang as MessageLanguage)).toBe(c.expected);
  });

  it.each(fixture.formatAmount)('formatAmount($amount, $currency, $lang)', (c) => {
    expect(formatAmount(c.amount as number | string, c.currency, c.lang as MessageLanguage)).toBe(c.expected);
  });

  it('writes the same date as the platform’s Gregorian calendar with Latin digits (no ICU dependency in the result)', () => {
    for (const c of fixture.formatDate.filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.iso) && x.expected !== x.iso)) {
      const [y, m, d] = c.iso.split('-').map(Number);
      const intl = new Intl.DateTimeFormat(c.lang === 'ar' ? 'ar-u-ca-gregory-nu-latn' : 'en-GB', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
      }).format(new Date(Date.UTC(y, m - 1, d)));
      // Normalise the separators some ICU versions write differently (comma, Arabic comma, spaces).
      const words = (s: string) => s.replace(/[,،]/g, ' ').split(/\s+/).filter(Boolean);
      expect(words(formatDate(c.iso, c.lang as MessageLanguage))).toEqual(words(intl));
    }
  });
});
