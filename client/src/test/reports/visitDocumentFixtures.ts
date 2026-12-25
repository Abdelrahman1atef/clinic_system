import type {
  DetailedReport, DetailedReportAttachment, Letterhead, ReviewNotice, VisitDocumentWithLetterhead,
} from '../../api/visit-documents';

/** v1.63.14 (MVP §29): shared shapes and an element-tree reader for the three visit-document report tests. */

export const letterhead: Letterhead = {
  clinic: { id: 'org1', name: 'Smile Clinic', name_ar: 'عيادة الابتسامة', license_number: 'MOH-9', phone: '+966500000000', has_logo: false },
  branch: { id: 'br1', name: 'Main', name_ar: 'الرئيسي', address: 'King Fahd Road', city: 'Riyadh', phone: '+966500000001' },
  patient: {
    id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', first_name_ar: 'سارة', last_name_ar: 'علي', date_of_birth: '1990-05-01', gender: 'female',
    national_id: '1012345678', status: 'active',
  },
};

export const FIXED_EN = 'This is a medical report. It is not a sick leave and does not grant leave from work.';
export const FIXED_AR = 'هذا تقرير طبي وليس إجازة مرضية ولا يمنح إجازة من العمل';

export const medicalDocument = (over: Partial<VisitDocumentWithLetterhead> = {}): VisitDocumentWithLetterhead => ({
  id: 'vd1',
  kind: 'medical_report',
  status: 'issued',
  number: 'MR-2026-00001',
  issued_at: '2026-11-05T09:00:00.000Z',
  branch_id: 'br1',
  patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001' },
  encounter: { id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-11-05', status: 'completed' },
  issuer: { id: 'u2', name: 'Dina Doctor', name_ar: 'دينا', specialty: 'General dentistry', license_number: 'SCFHS-12345' },
  wording_confirmed: true,
  body_ar: 'راجعت المريضة اليوم.\nتم إجراء حشوة للسن 16.',
  body_en: 'The patient attended today.\nA filling was placed on tooth 16.',
  patient_id_number: null,
  fixed_line: { en: FIXED_EN, ar: FIXED_AR },
  cancelled: null,
  supersedes_id: null,
  superseded_by: null,
  created_at: '2026-11-05T09:00:00.000Z',
  letterhead,
  ...over,
});

export const reviewNotice = (over: Partial<ReviewNotice> = {}): ReviewNotice => ({
  encounter: { id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-11-05', status: 'completed' },
  follow_up: { date: '2026-11-19', time: '10:30', reason: 'Check the filling', source: 'visit' },
  doctor: { id: 'u2', name: 'Dina Doctor', name_ar: 'دينا' },
  letterhead,
  body_en: 'Please return for a review on 19 November 2026.',
  body_ar: 'يرجى مراجعة العيادة بتاريخ ١٩ نوفمبر ٢٠٢٦.',
  ...over,
});

export const attachment = (over: Partial<DetailedReportAttachment> = {}): DetailedReportAttachment => ({
  id: 'a1', title: 'Bitewing', file_name: 'bitewing.jpg', mime_type: 'image/jpeg', file_size: 100_000, category: 'xray', tooth_numbers: [3], is_private: false,
  created_at: '2026-11-05T08:00:00.000Z', embeddable: true, ...over,
});

export const detailedReport = (over: Partial<DetailedReport> = {}): DetailedReport => ({
  encounter: { id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-11-05', status: 'completed', start_time: '2026-11-05T09:00:00.000Z', end_time: '2026-11-05T09:40:00.000Z', reopened_at: null },
  doctor: { id: 'u2', name: 'Dina Doctor', name_ar: 'دينا' },
  letterhead,
  complaint: 'Pain on the upper right side',
  clinical_notes: 'Deep caries.\nNo swelling.',
  examination_notes: null,
  diagnoses: [{ id: 'd1', kind: 'diagnosis', code: 'K02.1', name: 'Dental caries into dentine', name_ar: 'تسوس في العاج', certainty: 'confirmed', tooth_numbers: [3] }],
  procedures: [{ id: 'pr1', name: 'Composite filling', status: 'completed', tooth_number: 3, surfaces: ['M', 'O'], kind: 'filling', planned: true, diagnosis: null }],
  prescriptions: [
    {
      id: 'rx1', number: 'RX-2026-00001', issued_at: '2026-11-05T09:30:00.000Z',
      items: [{ generic_name: 'Amoxicillin', generic_name_ar: 'أموكسيسيلين', form: 'capsule', strength: '500 mg', dose: 1, dose_unit: 'capsule', frequency: 'tid', duration_days: 5, instructions_en: null, instructions_ar: null }],
    },
  ],
  intake: { systolic: 120, diastolic: 80, pulse: 72, temperature: 36.8, weight: 70, height: 175, bmi: 22.9, notes: null, glucose_timing: null },
  follow_up: { needed: true, date: '2026-11-19', notes: 'Review the filling' },
  treatment_plan_id: null,
  attachments: [
    attachment(),
    attachment({ id: 'a2', title: null, file_name: 'photo.png', mime_type: 'image/png', tooth_numbers: [] }),
    attachment({ id: 'pdf1', title: 'Lab result', file_name: 'lab.pdf', mime_type: 'application/pdf', embeddable: false, category: 'lab_report', tooth_numbers: [] }),
  ],
  ...over,
});

/** What an element tree of a mocked-react-pdf report holds, with the report's own function components expanded. */
export interface Collected {
  texts: string[];
  images: string[];
  pageSizes: string[];
}

type Node = unknown;

const flat = (node: Node): string => {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(flat).join('');
  // a Text nested in a Text is another run of the same label, not another label: a bilingual label drawn as one run per
  // language ("No." and "الرقم") prints as one label, so its runs are joined and the label is not split. A run is either the
  // mocked primitive (a `displayName`) or a wrapper component such as `ShapedText`, which is called the way the walk calls
  // any component - a nested run never holds a page, an image or a view, so anything else still flattens to nothing.
  const element = node as { type?: unknown; props?: Record<string, unknown>; children?: unknown };
  // a mocked primitive is called with its props and returns them, so what comes back is a props object rather than an element
  if (element.type === undefined && element.props === undefined && element.children !== undefined) return flat(element.children);
  // a fragment is its children, nothing else
  if (typeof element.type === 'symbol') return flat(element.props?.children);
  if (typeof element.type === 'function') return flat((element.type as (p: Record<string, unknown>) => Node)(element.props ?? {}));
  return '';
};

/**
 * Walks a report element: the mocked react-pdf primitives carry a `displayName` and stay as they are, any other function component (the report itself, the shared
 * parts - none uses a hook) is called so its output joins the walk.
 */
export const collect = (root: Node): Collected => {
  const out: Collected = { texts: [], images: [], pageSizes: [] };
  const walk = (node: Node): void => {
    if (node === null || node === undefined || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    const element = node as { type?: unknown; props?: Record<string, unknown> };
    if (element.type === undefined || element.props === undefined) return;
    const { type, props } = element as { type: unknown; props: Record<string, unknown> };
    if (typeof type === 'function' && !(type as { displayName?: string }).displayName) {
      walk((type as (p: Record<string, unknown>) => Node)(props));
      return;
    }
    const name = typeof type === 'function' ? (type as { displayName?: string }).displayName : String(type);
    // one entry per label: its own runs are already inside `flat`, so walking them again would print the label twice
    if (name === 'Text') {
      out.texts.push(flat(props.children));
      return;
    }
    if (name === 'Image' && typeof props.src === 'string') out.images.push(props.src);
    if (name === 'Page' && typeof props.size === 'string') out.pageSizes.push(props.size);
    walk(props.children);
  };
  walk(root);
  return out;
};

/** Every printed text of the report on one string. */
export const printed = (root: Node): string => collect(root).texts.join('\n');

export interface TreeElement {
  name: string;
  props: Record<string, unknown>;
}

const isTreeElement = (node: Node): node is TreeElement => {
  const candidate = node as { name?: unknown; props?: unknown; type?: unknown };
  return typeof candidate === 'object' && candidate !== null && typeof candidate.name === 'string' && candidate.props !== undefined && candidate.type === undefined;
};

/** Every element of the report in document order, a function component replaced by what it returns. */
export const elements = (root: Node): TreeElement[] => {
  const out: TreeElement[] = [];
  const walk = (node: Node): void => {
    if (node === null || node === undefined || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (isTreeElement(node)) {
      out.push(node);
      walk(node.props.children);
      return;
    }
    const element = node as { type?: unknown; props?: Record<string, unknown> };
    if (element.type === undefined || element.props === undefined) return;
    const { type, props } = element;
    if (typeof type === 'function' && !(type as { displayName?: string }).displayName) {
      walk((type as (p: Record<string, unknown>) => Node)(props));
      return;
    }
    out.push({ name: typeof type === 'function' ? ((type as { displayName?: string }).displayName ?? '') : String(type), props });
    walk(props.children);
  };
  walk(root);
  return out;
};

/** The text a part of the tree prints. */
export const textOf = (node: Node): string =>
  elements(node)
    .filter((e) => e.name === 'Text')
    .map((e) => flat(e.props.children))
    .join('\n');

/** The innermost element of that kind whose printed text holds every one of these lines - the part that carries a pattern, not the page around it. */
export const innermostHolding = (root: Node, name: string, lines: string[]): TreeElement | null => {
  const found = elements(root).filter((e) => e.name === name && lines.every((line) => textOf(e).includes(line)));
  return found.length > 0 ? found[found.length - 1] : null;
};

/** The margin under a style: an array of styles applies last-wins, as react-pdf reads it. */
const marginOf = (style: unknown): number | undefined => {
  const styles = Array.isArray(style) ? style : [style];
  return styles.reduce<number | undefined>((margin, one) => {
    const value = (one as { marginBottom?: unknown } | null | undefined)?.marginBottom;
    return typeof value === 'number' ? value : margin;
  }, undefined);
};

/** Every printed text of a part of the tree with the margin under it, in document order. */
export const textMargins = (root: Node): { text: string; marginBottom: number | undefined }[] =>
  elements(root)
    .filter((e) => e.name === 'Text')
    .map((e) => ({ text: flat(e.props.children), marginBottom: marginOf(e.props.style) }));
