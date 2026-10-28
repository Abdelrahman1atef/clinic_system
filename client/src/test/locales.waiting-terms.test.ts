import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import en from '../../public/locales/en/translation.json';
import ar from '../../public/locales/ar/translation.json';

const localesRoot = path.resolve(__dirname, '../../public/locales');

const values = (obj: unknown): string[] =>
  typeof obj === 'string' ? [obj] : obj && typeof obj === 'object' ? Object.values(obj).flatMap(values) : [];

/**
 * 048 (MVP v1.46 §8 rule 18; owner decision D4 of 2026-10-28, the clinic's feedback of 2026-10-27): in Arabic the day's
 * queue is «قائمة الانتظار» and the appointment waitlist keeps «قائمة انتظار الحجز», so the two never share a name (the
 * 2026-10-19 clash, reception note N2). English keeps *Waiting room* / *Waitlist*; the hall («صالة الانتظار») is a third name.
 */
describe('Arabic names of the waiting room and the waitlist (048)', () => {
  it('no Arabic file of the clinic app says «غرفة الانتظار» any more', () => {
    const files = fs.readdirSync(path.join(localesRoot, 'ar')).filter((f) => f.endsWith('.json'));
    const hits = files.flatMap((f) =>
      values(JSON.parse(fs.readFileSync(path.join(localesRoot, 'ar', f), 'utf8'))).filter((v) => v.includes('غرفة الانتظار')).map((v) => `${f}: ${v}`)
    );
    expect(hits).toEqual([]);
  });

  it('names the queue «قائمة الانتظار» and the appointment waitlist «قائمة انتظار الحجز»', () => {
    expect(ar.topbar.queue).toBe('قائمة الانتظار');
    expect(ar.topbar.queue_title).toBe('قائمة انتظار اليوم');
    expect(ar.dashboard.waiting_list.title).toBe('قائمة الانتظار');
    expect(ar.waiting.table_label).toBe('قائمة الانتظار');
    expect(ar.waitlist.title).toBe('قائمة انتظار الحجز');
    expect(ar.billingSettings.checkin_payment_required).toBe('الدفع قبل الدخول إلى قائمة الانتظار');
  });

  it('keeps the English names', () => {
    expect(en.topbar.queue).toBe('Waiting room');
    expect(en.waitlist.title).toBe('Waitlist');
  });
});
