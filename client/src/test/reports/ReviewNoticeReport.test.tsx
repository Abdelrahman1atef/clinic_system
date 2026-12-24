import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-pdf/renderer', () => {
  const passthrough = (name: string) => {
    const Component = (props: Record<string, unknown>) => props;
    Component.displayName = name;
    return Component;
  };
  return {
    Document: passthrough('Document'),
    Page: passthrough('Page'),
    View: passthrough('View'),
    Text: passthrough('Text'),
    Image: passthrough('Image'),
    Svg: passthrough('Svg'),
    Path: passthrough('Path'),
    StyleSheet: { create: (sheet: Record<string, unknown>) => sheet },
    Font: { register: vi.fn(), registerHyphenationCallback: vi.fn() },
  };
});

import i18n from '../../i18n';
import { ReviewNoticeReport } from '../../reports/ReviewNoticeReport';
import type { ReviewNotice } from '../../api/visit-documents';
import { collect, innermostHolding, printed, reviewNotice, textMargins } from './visitDocumentFixtures';

const render = (notice: ReviewNotice, language = 'en') =>
  ReviewNoticeReport({ notice, logo: null, tEn: i18n.getFixedT('en'), tAr: i18n.getFixedT('ar'), language });

/** v1.63.14 (MVP §29 VD6, VD9): the review notice's print - a short A4 courtesy note (one page, even with a long reason). */
describe('ReviewNoticeReport', () => {
  it('is a short A4 note titled in both languages, with the letterhead and the patient', () => {
    const tree = render(reviewNotice());
    expect(collect(tree).pageSizes).toEqual(['A4']);
    const body = printed(tree);
    expect(body).toContain('Review notice - إشعار مراجعة');
    expect(body).toContain('Smile Clinic');
    expect(body).toContain('عيادة الابتسامة');
    expect(body).toContain('Sara Ali / سارة علي');
    expect(body).toContain('P-00001');
  });

  it('shows the follow-up date, time and reason, and the doctor', () => {
    const body = printed(render(reviewNotice()));
    expect(body).toContain('Review date / موعد المراجعة');
    expect(body).toContain('Time / الوقت: 10:30');
    expect(body).toContain('Reason / سبب المراجعة: Check the filling');
    expect(body).toContain('Dina Doctor / دينا');
  });

  it('leaves the time and the reason out when the visit holds none', () => {
    const body = printed(render(reviewNotice({ follow_up: { date: '2026-11-19', time: null, reason: null, source: 'appointment' } })));
    expect(body).toContain('Review date / موعد المراجعة');
    expect(body).not.toContain('Time / الوقت');
    expect(body).not.toContain('Reason / سبب المراجعة');
  });

  it('prints the rendered wording as one note in both languages - English first, its Arabic directly under it', () => {
    const body = printed(render(reviewNotice()));
    expect(body).toContain('Please return for a review on 19 November 2026.');
    expect(body).toContain('يرجى مراجعة العيادة');
    expect(body.indexOf('Please return for a review on 19 November 2026.')).toBeLessThan(body.indexOf('يرجى مراجعة العيادة'));
    const note = innermostHolding(render(reviewNotice()), 'View', ['Please return for a review on 19 November 2026.', 'يرجى مراجعة العيادة']);
    expect(note).not.toBeNull();
    const margins = textMargins(note!);
    expect(margins[0].marginBottom).toBe(0); // the English, so the Arabic starts on the very next line
    expect(margins[1].marginBottom).toBeGreaterThan(0);
  });

  it('has no number, no signature or stamp box, no mark, no QR and no code', () => {
    const tree = render(reviewNotice());
    const body = printed(tree);
    expect(body).not.toMatch(/MR-|Report number/);
    expect(body).not.toMatch(/signature|stamp|sample|cancelled|qr|verif/i);
    expect(collect(tree).images).toEqual([]);
  });

  it('prints for any interface language the same headings', () => {
    expect(printed(render(reviewNotice(), 'ar'))).toContain('Review notice - إشعار مراجعة');
  });
});
