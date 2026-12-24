import { afterEach, describe, expect, it, vi } from 'vitest';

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

import { ChartReport } from '../../reports/ChartReport';
import { setPrintContext } from '../../reports/printContext';
import type { ChartReportSource } from '../../reports/builders';
import type { PermissionCheck } from '../../reports/sections';
import { serialize } from './serialize';

/**
 * #535: the five clinical documents that take their letterhead from the session rather than from an organisation header
 * (chart, perio, stability, treatment plan, visit) drew no watermark at all, because the print context carried the clinic's
 * name and nothing else. These cases drive a real call site - not the shell with a hand-passed organisation - so the
 * wiring is what is under test.
 */
const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const source: ChartReportSource = {
  patient: { id: 'p1', patient_number: 'P-1', first_name: 'Sara', last_name: 'Ali', first_name_ar: null, last_name_ar: null },
  conditions: [],
  existingWork: [],
  plannedWork: [],
  findings: [],
};
const can: PermissionCheck = () => true;
const t = (key: string) => key;

afterEach(() => setPrintContext(null));

/**
 * The report as the shell draws it: the call site returns a `ReportDocument` element, so the element's own function is
 * invoked with the props the call site passed it. That is what makes this a call-site case rather than a shell case - the
 * props under test are the ones `ChartReport` actually passes.
 */
const pageOf = (rtl = false) => {
  const element = ChartReport({ source, can, rtl, t }) as unknown as { type: (p: unknown) => unknown; props: unknown };
  return serialize(element.type(element.props));
};

describe('a document whose letterhead comes from the print context', () => {
  it('draws the clinic logo as its watermark', () => {
    setPrintContext({
      clinic: { name: 'Smile Clinic', name_ar: 'عيادة الابتسامة', logo: LOGO, logo_opacity: 0.11 },
      user: { name: 'Dina Doctor' },
      timeFormat: '12h',
      t: t as never,
    });
    const tree = pageOf();
    expect(tree).toContain(LOGO);
    expect(tree).toContain('"opacity":0.11');
  });

  it('falls back to the fixed opacity when the logo arrived without a measurement', () => {
    setPrintContext({ clinic: { name: 'Smile Clinic', logo: LOGO }, user: { name: 'Dina Doctor' }, timeFormat: '12h', t: t as never });
    expect(pageOf()).toContain('"opacity":0.06');
  });

  it('draws no mark for a clinic that has no logo, and still prints the clinic name', () => {
    setPrintContext({ clinic: { name: 'Smile Clinic', logo: null }, user: { name: 'Dina Doctor' }, timeFormat: '12h', t: t as never });
    const tree = pageOf();
    expect(tree).toContain('Smile Clinic');
    expect(tree).not.toContain('"opacity":0.06');
  });
});
