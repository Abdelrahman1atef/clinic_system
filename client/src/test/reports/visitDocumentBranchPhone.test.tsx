import { describe, expect, it, vi } from 'vitest';

// react-pdf renders with its own layout engine (no DOM) - mocked at the module boundary, as the other visit-document report tests do, so the element
// tree can be read as text.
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
import { MedicalReport } from '../../reports/MedicalReportReport';
import { letterhead, medicalDocument, printed } from './visitDocumentFixtures';

/**
 * #1196: clearing a branch's phone is the one printed behaviour this slice changes, and there are two paths into it. What a document prints is what
 * matters, so this reads the rendered tree rather than the payload the dialog sends.
 *
 * One rule, both paths: a clear through the screen writes NULL, and a branch phone sent as an empty string is normalised to NULL at the validator, so
 * `branch?.phone ?? clinic.phone` falls back to the clinic's number either way - the same rule messaging has always applied (`message.render.ts`: the
 * branch phone when it is not blank, otherwise the organisation's). Without the normalisation the two paths disagreed: `??` does not fall back on `''`,
 * so a document for a branch whose phone had been emptied by an API caller printed no phone line at all.
 */
type LetterheadBranch = NonNullable<typeof letterhead.branch>;
const BRANCH = letterhead.branch as LetterheadBranch;
const render = (branch: LetterheadBranch, language = 'en') =>
  MedicalReport({
    document: medicalDocument({ letterhead: { ...letterhead, branch } }),
    visitCancelled: false,
    logo: null,
    tEn: i18n.getFixedT('en'),
    tAr: i18n.getFixedT('ar'),
    language,
  });

const CLINIC_PHONE = '+966500000000';
const BRANCH_PHONE = '+966500000001';

describe('#1196 a cleared branch phone on a visit document', () => {
  it.each(['en', 'ar'])('prints the clinic number when the branch phone is null (%s)', (language) => {
    const text = printed(render({ ...BRANCH, phone: null }, language));
    expect(text).toContain(CLINIC_PHONE);
    expect(text).not.toContain(BRANCH_PHONE);
  });

  it('still prints the branch number when the branch has one', () => {
    const text = printed(render(BRANCH));
    expect(text).toContain(BRANCH_PHONE);
    expect(text).not.toContain(CLINIC_PHONE);
  });
});
