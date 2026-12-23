import { describe, expect, it, vi } from 'vitest';

// react-pdf renders with its own layout engine (no DOM) — mocked at the module boundary (T120) so
// the report element tree can be inspected as plain React elements with no renderer at all.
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
    StyleSheet: { create: (sheet: Record<string, unknown>) => sheet },
    Font: { register: vi.fn(), registerHyphenationCallback: vi.fn() },
  };
});

import { ReportDocument, ReportImage, styles } from '../../reports/ReportDocument';
import { PRINT } from '../../reports/printStandard';
import { ChartReport } from '../../reports/ChartReport';
import { serialize } from './serialize';

const patient = { id: 'p1', patient_number: 'P-1', first_name: 'Sara', last_name: 'Ali', first_name_ar: 'سارة', last_name_ar: 'علي' };
const t = (key: string) => key;

describe('ReportDocument (021 US13) — Arabic direction and chart images', () => {
  it('uses direction rtl for an Arabic document and the plain style for English', () => {
    const arDoc = ReportDocument({ title: 't', patient, rtl: true, children: null });
    const page = arDoc.props.children as { props: { style: unknown[] } };
    expect(page.props.style).toContain(styles.pageRtl);

    const enDoc = ReportDocument({ title: 't', patient, rtl: false, children: null });
    const enPage = enDoc.props.children as { props: { style: unknown } };
    expect(enPage.props.style).toBe(styles.page);
  });

  it('keeps a gap before the dash of the patient line: a margin, since react-pdf trims leading spaces of a flex item', () => {
    const doc = ReportDocument({ title: 't', patient, rtl: false, children: null });
    const text = serialize(doc);
    expect(text).toContain('Sara Ali');
    expect(text).toContain('P-1');
    expect(text).not.toMatch(/"children":"\s+—/);
    const marginOf = JSON.stringify(styles.patientNumber);
    expect(marginOf).toContain('marginHorizontal');
    // 062 (merge 3 review): name, dash and number are three pieces of a row (row-reverse in Arabic), so the line reads name - number in the language's own order
    expect(text).toMatch(/Sara Ali.*"—".*P-1/);
    expect(serialize(ReportDocument({ title: 't', patient, rtl: true, children: null }))).toContain('row-reverse');
  });

  it('never applies a mirror/flip transform to the chart image, regardless of document direction', () => {
    const image = ReportImage({ src: 'data:image/png;base64,abc' });
    expect(image?.props.style).toBe(styles.chartImage);
    const styleStr = JSON.stringify(styles.chartImage);
    expect(styleStr).not.toMatch(/scaleX\(-1\)|rotate|mirror/i);
  });

  it('ChartReport only renders the sections the viewer may read (FR-085)', () => {
    const source = {
      patient,
      conditions: [{ label: 'a', value: 'b' }],
      existingWork: [{ label: 'a', value: 'b' }],
      plannedWork: [{ label: 'a', value: 'b' }],
      findings: [{ label: 'a', value: 'b' }],
    };
    const can = (resource: string) => resource === 'dental_chart';
    // ChartReport returns <ReportDocument>{sections}</ReportDocument> — its children are the section
    // elements built from the (already permission-filtered) data, before ReportDocument itself runs.
    const doc = ChartReport({ source, can, rtl: false, t });
    const children = doc.props.children as { props: { lines?: unknown } }[];
    const withLines = children.filter((c) => c?.props?.lines);
    // only dental_chart sections (conditions, existingWork) carry lines — plannedWork/findings are undefined
    expect(withLines.length).toBe(2);
  });

  it('names the tooth notation under the patient line when the report shows teeth (audit 2026-10-25 CLN-06)', () => {
    const source = { patient, notation: 'Tooth numbering: FDI', conditions: [], existingWork: [], plannedWork: [], findings: [] };
    const report = ChartReport({ source, can: () => true, rtl: false, t });
    expect(report.props.notation).toBe('Tooth numbering: FDI');
    const doc = ReportDocument({ title: 't', patient, rtl: false, notation: 'Tooth numbering: FDI', children: null });
    expect(serialize(doc)).toContain('Tooth numbering: FDI');
    expect(serialize(ReportDocument({ title: 't', patient, rtl: false, children: null }))).not.toContain('Tooth numbering');
  });
});

/**
 * #474: the A5 prescription printed no page footer at all. The cause was the A5 leading itself: `lineHeight` on the Page is re-resolved on every pagination
 * pass - react-pdf takes the number the parent resolved and multiplies it by the child's font size again - so after four passes 1.35 had become 8857 pt, and
 * the footer, whose box is anchored 14 pt off the foot, was drawn thousands of points above the sheet. The leading now sits on one wrapper View around the
 * document's text, where it is resolved once; the Page carries none, and the footer stays outside the wrapper.
 */
describe('ReportDocument — the A5 leading rides on the text, never on the Page (#474)', () => {
  type Node = { props?: Record<string, unknown> };
  const walk = (node: unknown, visit: (n: Node) => void): void => {
    if (Array.isArray(node)) {
      node.forEach((child) => walk(child, visit));
      return;
    }
    if (!node || typeof node !== 'object') return;
    const n = node as Node;
    if (n.props) visit(n);
    if (n.props && n.props.children !== undefined) walk(n.props.children, visit);
  };

  it('keeps lineHeight off the Page and puts the A5 leading on a wrapper around the text', () => {
    const doc = ReportDocument({ title: 'A5 title', patient, rtl: false, size: 'A5', compactLineSpacing: true, children: null });
    const page = doc.props.children as Node;
    // the Page's own style: no leading of any kind - an inherited one compounds by the type size on every pass
    expect(JSON.stringify(page.props?.style)).not.toContain('lineHeight');
    // the leading itself is the A5 ratio against the A5 body size
    expect(styles.pageCompact).toMatchObject({ fontSize: PRINT.a5.body, lineHeight: PRINT.a5.leading });

    let wrapper: Node | undefined;
    walk(page, (node) => {
      if (node.props?.style === styles.pageCompact) wrapper = node;
    });
    expect(wrapper).toBeDefined();
    // the document's text is inside the wrapper; the footer element is a sibling of it, so it keeps the page's own frame
    expect(serialize(wrapper)).toContain('A5 title');
    expect(serialize(wrapper)).not.toContain('"language":"en"');
    expect(serialize(page)).toContain('"language":"en"');
  });

  it('leaves an A4 document without the wrapper', () => {
    const doc = ReportDocument({ title: 'A4 title', patient, rtl: false, children: null });
    let wrapped = false;
    walk(doc, (node) => {
      if (node.props?.style === styles.pageCompact) wrapped = true;
    });
    expect(wrapped).toBe(false);
  });
});
