import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import fixture from '../../fixtures/message-placeholders-reference.json';
import en from '../../../../public/locales/en/translation.json';
import ar from '../../../../public/locales/ar/translation.json';
import {
  ALLOWED_BY_TYPE, BODY_LIMITS, COMMON, PLACEHOLDERS, SUBJECT_LIMIT,
  bodyLimit, extractPlaceholders, formatAmount, formatDate, formatPrescriptionLines, formatTime, invalidPlaceholders, render, renderSample, sampleValues,
  type MessageChannelName, type MessageLanguage, type PlaceholderValues, type PrescriptionLine, type SampleLabels, type TemplateType,
} from '../../../components/messages/placeholders';

const SERVER_FIXTURE = path.resolve(__dirname, '../../../../../server/tests/fixtures/message-placeholders-reference.json');

/** 023 research R2: the client mirror against the fixture the server runs too (MVP v1.18 §13 placeholders, rules 10, 11, 19). */
describe('message placeholders (client mirror)', () => {
  it.skipIf(!fs.existsSync(SERVER_FIXTURE))('keeps an identical copy of the server fixture', () => {
    expect(JSON.parse(fs.readFileSync(SERVER_FIXTURE, 'utf8'))).toEqual(fixture);
  });

  it('lists the fifteen §13 placeholders (053: + the prescription’s three), the common set and each type’s allowed set', () => {
    expect(PLACEHOLDERS).toEqual(fixture.placeholders);
    expect(COMMON).toEqual(fixture.common);
    expect(ALLOWED_BY_TYPE).toEqual(fixture.allowedByType);
  });

  it('limits each channel’s body and the subject (rule 19)', () => {
    expect(BODY_LIMITS).toEqual(fixture.bodyLimit);
    for (const channel of Object.keys(fixture.bodyLimit) as MessageChannelName[]) expect(bodyLimit(channel)).toBe(fixture.bodyLimit[channel]);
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

  // 053 phase 1b (MVP v1.51 §28 RX17): one line of text, joined by " ؛ " — never a line break (WhatsApp template parameters).
  it.each(fixture.prescriptionLines)('formatPrescriptionLines: $name', (c) => {
    const text = formatPrescriptionLines(c.lines as PrescriptionLine[], c.lang as MessageLanguage);
    expect(text).toBe(c.expected);
    expect(text).not.toMatch(/[\n\r\t]| {5,}/);
  });

  describe('renderSample (template editor preview)', () => {
    const labels = (catalogue: { messages: { sample: SampleLabels } }) => catalogue.messages.sample;

    it('fills every placeholder in both languages, with the sample texts of the locale files', () => {
      const body = PLACEHOLDERS.map((p) => `{{${p}}}`).join(' | ');
      for (const [lang, catalogue] of [['en', en], ['ar', ar]] as const) {
        const out = renderSample(body, lang, labels(catalogue));
        expect(out.unfilled).toEqual([]);
        expect(out.text).not.toContain('{{');
        expect(Object.keys(sampleValues(lang, labels(catalogue))).sort()).toEqual([...PLACEHOLDERS].sort());
      }
    });

    it('formats the sample date, time and amounts in the template language and currency', () => {
      expect(renderSample('{{appointment_date}} {{appointment_time}} {{outstanding_balance}}', 'ar', labels(ar)).text).toBe('الخميس، 8 أكتوبر 2026 10:30 ص 1,250.00 ريال');
      expect(renderSample('{{invoice_amount}} — {{patient_first_name}}', 'en', labels(en), 'AED').text).toBe('350.00 AED — Sara');
    });

    it('reports an unknown placeholder instead of filling it', () => {
      expect(renderSample('Hi {{patient_nam}}', 'en', labels(en))).toEqual({ text: 'Hi {{patient_nam}}', unfilled: ['patient_nam'] });
    });
  });
});
