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

/**
 * #535: the clinic's logo watermarks the document. The mark is the organisation's own logo (the one the letterhead draws), it is derived from the logo's
 * ink, it is absent when the clinic has no logo, and it never sits on a document that already carries a state label - a cancelled prescription keeps
 * CANCELLED as its only mark.
 */
describe('#535 — the clinic logo as the watermark', () => {
  const logo = 'data:image/png;base64,CLINIC-LOGO';
  const pageOf = (element: { props: { children: unknown } }) => element.props.children as { props: { children: unknown } };
  // the page's content sits inside the direction provider (`RtlProvider`), so unwrap one level
  const childrenOf = (page: { props: { children: unknown } }) => {
    const children = page.props.children;
    const list = Array.isArray(children) ? children : [children];
    return list.flatMap((child) => {
      const inner = (child as { props?: { children?: unknown } } | null)?.props?.children;
      return Array.isArray(inner) ? inner : [child];
    });
  };
  const imagesOf = (page: { props: { children: unknown } }) =>
    childrenOf(page).filter((child) => (child as { type?: { displayName?: string } } | null)?.type?.displayName === 'Image');

  it('draws the logo behind the content at the opacity derived from it', () => {
    const doc = ReportDocument({ title: 't', rtl: false, organization: { name: 'Smile Clinic', logo, logo_opacity: 0.11 }, children: null });
    const images = imagesOf(pageOf(doc));
    expect(images).toHaveLength(1);
    expect((images[0] as { props: { src: string } }).props.src).toBe(logo);
    expect((images[0] as { props: { style: unknown[] } }).props.style).toEqual([styles.watermarkImage, { opacity: 0.11 }]);
    // `fixed` is what makes it a watermark rather than a first-page mark: without it pages 2 onward of a long report are unmarked, and every other
    // assertion in this file stays green, so the prop itself is the property and it is asserted on the element that carries it.
    expect((images[0] as { props: { fixed?: boolean } }).props.fixed).toBe(true);
    // behind the content: the mark is drawn before the body of the document
    const order = childrenOf(pageOf(doc)).map((child) => (child as { type?: { displayName?: string } } | null)?.type?.displayName ?? String(child));
    expect(order.indexOf('Image')).toBeLessThan(order.length - 1);
    expect(order.indexOf('Image')).toBeGreaterThan(-1);
  });

  it('repeats the mark on every page, not only the first', () => {
    // A multi-page document draws its page element once and @react-pdf repeats what is `fixed` on each page it lays out. Removing the prop would leave
    // page 1 marked and pages 2 onward blank, which no other case here and no export pin would notice - the harness pins page one.
    const doc = ReportDocument({ title: 't', rtl: false, organization: { name: 'Smile Clinic', logo, logo_opacity: 0.11 }, children: null });
    const marks = childrenOf(pageOf(doc)).filter((child) => {
      const displayName = (child as { type?: { displayName?: string } } | null)?.type?.displayName;
      return displayName === 'Image' || displayName === 'Text';
    });
    const image = marks.find((child) => (child as { type?: { displayName?: string } }).type?.displayName === 'Image');
    expect((image as { props: { fixed?: boolean } }).props.fixed).toBe(true);
    // the state label is the other mark, and it repeats for the same reason. Walk the tree rather than one level: the label is wrapped in the
    // direction provider, and a search that assumes its depth is a second thing that can rot.
    const labelled = ReportDocument({ title: 't', rtl: false, watermark: 'CANCELLED', organization: { name: 'Smile Clinic', logo: null }, children: null });
    const withStyle = (element: unknown, style: unknown, seen: unknown[] = []): { props: { fixed?: boolean } }[] => {
      if (element === null || typeof element !== 'object' || seen.includes(element)) return [];
      seen.push(element);
      const node = element as { props?: { style?: unknown; children?: unknown }; type?: unknown };
      const here = node.props?.style === style ? [node as { props: { fixed?: boolean } }] : [];
      const children = node.props?.children;
      const list = Array.isArray(children) ? children : children === undefined ? [] : [children];
      return [...here, ...list.flatMap((child) => withStyle(child, style, seen))];
    };
    const labels = withStyle(labelled, styles.watermark);
    expect(labels).toHaveLength(1);
    expect(labels[0].props.fixed).toBe(true);
  });

  it('draws it at the fallback opacity when nothing measured the logo', () => {
    const images = imagesOf(pageOf(ReportDocument({ title: 't', rtl: false, organization: { name: 'Smile Clinic', logo }, children: null })));
    expect((images[0] as { props: { style: unknown[] } }).props.style).toEqual([styles.watermarkImage, { opacity: 0.06 }]);
  });

  it('draws no mark at all when the clinic has set no logo', () => {
    expect(imagesOf(pageOf(ReportDocument({ title: 't', rtl: false, organization: { name: 'Smile Clinic', logo: null }, children: null })))).toHaveLength(0);
    expect(imagesOf(pageOf(ReportDocument({ title: 't', rtl: false, children: null })))).toHaveLength(0);
  });

  it('keeps a state label as the only mark of a document that carries one', () => {
    const doc = ReportDocument({ title: 't', rtl: false, watermark: 'CANCELLED', organization: { name: 'Smile Clinic', logo, logo_opacity: 0.11 }, children: null });
    expect(imagesOf(pageOf(doc))).toHaveLength(0);
    // the label itself is untouched: same style, same place, still printed
    expect(serialize(doc)).toContain('CANCELLED');
    expect(styles.watermark).toMatchObject({ top: '42%', opacity: 0.18, transform: 'rotate(-30deg)' });
  });

  it('places the mark in the band the print standard reserves for it, on both papers', () => {
    expect(styles.watermarkImage).toMatchObject({ top: '28%', left: '22.5%', width: '55%', height: '26%', objectFit: 'contain' });
    expect(JSON.stringify(styles.watermarkImage)).not.toMatch(/rotate|scaleX/);
  });
});
