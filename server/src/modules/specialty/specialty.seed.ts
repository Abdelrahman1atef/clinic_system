import type { SpecialtyStatus } from '@prisma/client';
import * as repo from './specialty.repository';

/**
 * 028 US11 (research R10): the starter registry, insert-only by slug — body regions *head-and-neck → mouth → teeth /
 * gums / jaw*, *face*, *eyes*, *skin*, *whole body*; Dentistry and its sub-specialties; dermatology, ophthalmology and
 * pediatrics as *requested*. An existing row is never changed, so the operator's edits survive every run.
 *
 * 033 (MVP v1.28 §26 G28–G29): every region carries an explorer anchor, the body gains brain / ENT / heart / lungs /
 * abdomen / kidneys / pelvis / bones and joints / mind, twelve more specialties are listed as *requested* (so the whole
 * body can be explored and demand measured), and the available dental specialties carry keyed coverage. On an existing
 * database the run fills only what is still blank — a null `anchor_key`, an empty `coverage` — and changes nothing else.
 */
export interface RegionSeed { slug: string; name: string; name_ar: string; parent?: string; anchor: string | null; sort: number }

export const REGIONS: RegionSeed[] = [
  { slug: 'head-and-neck', name: 'Head and neck', name_ar: 'الرأس والرقبة', anchor: 'head', sort: 10 },
  { slug: 'mouth', name: 'Mouth', name_ar: 'الفم', parent: 'head-and-neck', anchor: 'mouth', sort: 10 },
  { slug: 'teeth', name: 'Teeth', name_ar: 'الأسنان', parent: 'mouth', anchor: 'teeth', sort: 10 },
  { slug: 'gums', name: 'Gums', name_ar: 'اللثة', parent: 'mouth', anchor: 'gums', sort: 20 },
  { slug: 'jaw', name: 'Jaw', name_ar: 'الفك', parent: 'mouth', anchor: 'jaw', sort: 30 },
  { slug: 'face', name: 'Face', name_ar: 'الوجه', anchor: 'face', sort: 20 },
  { slug: 'eyes', name: 'Eyes', name_ar: 'العيون', anchor: 'eyes', sort: 30 },
  { slug: 'skin', name: 'Skin', name_ar: 'الجلد', anchor: 'skin', sort: 40 },
  { slug: 'whole-body', name: 'Whole body', name_ar: 'الجسم كله', anchor: 'whole', sort: 50 },
  // 033
  { slug: 'brain', name: 'Brain and nerves', name_ar: 'الدماغ والأعصاب', anchor: 'brain', sort: 5 },
  { slug: 'ears-nose-throat', name: 'Ears, nose and throat', name_ar: 'الأذن والأنف والحنجرة', parent: 'head-and-neck', anchor: 'ent', sort: 40 },
  { slug: 'heart', name: 'Heart', name_ar: 'القلب', anchor: 'chest', sort: 60 },
  { slug: 'lungs', name: 'Lungs', name_ar: 'الرئتان', anchor: 'lungs', sort: 70 },
  { slug: 'abdomen', name: 'Abdomen', name_ar: 'البطن', anchor: 'abdomen', sort: 80 },
  { slug: 'kidneys', name: 'Kidneys and urinary tract', name_ar: 'الكلى والمسالك البولية', anchor: 'kidneys', sort: 90 },
  { slug: 'pelvis', name: 'Pelvis', name_ar: 'الحوض', anchor: 'pelvis', sort: 100 },
  { slug: 'bones-joints', name: 'Bones and joints', name_ar: 'العظام والمفاصل', anchor: 'joints', sort: 110 },
  { slug: 'mind', name: 'Mind and behaviour', name_ar: 'الصحة النفسية', anchor: null, sort: 120 },
];

export interface SpecialtySeed {
  slug: string; name: string; name_ar: string; parent?: string; region: string; status: SpecialtyStatus; modules: string[];
  summary: string; summary_ar: string; coverage?: CoverageLine[]; featured?: boolean; sort: number;
}

/** A coverage line; `key` (033, one of COVERAGE_KEYS) ties it to a module, an icon and a tour step on the public site. */
export interface CoverageLine { text: string; text_ar: string; included: boolean; key?: string }

const DENTAL = ['dental.chart', 'dental.perio'];

const line = (key: string, text: string, text_ar: string): CoverageLine => ({ key, text, text_ar, included: true });

const CORE: CoverageLine[] = [
  line('appointments', 'Appointments and the day board', 'المواعيد ولوحة اليوم'),
  line('patients', 'Patient files and history', 'ملفات المرضى والتاريخ المرضي'),
  line('visits', 'Guided visits with findings', 'زيارات موجهة مع التشخيصات'),
  line('intake', 'Vital signs at reception', 'العلامات الحيوية عند الاستقبال'),
];

const MONEY_AND_CARE: CoverageLine[] = [
  line('documents', 'X-rays and documents', 'الأشعة والمستندات'),
  line('billing', 'Invoices, payments and VAT', 'الفواتير والمدفوعات وضريبة القيمة المضافة'),
  line('insurance', 'Insurance shares', 'حصص التأمين'),
  line('messaging', 'WhatsApp, SMS and e-mail reminders', 'تذكيرات واتساب والرسائل النصية والبريد'),
  line('follow_ups', 'Follow-up list', 'قائمة المتابعة'),
  line('reports', 'Reports and dashboard', 'التقارير ولوحة المتابعة'),
];

const requested = (slug: string, name: string, name_ar: string, region: string, summary: string, summary_ar: string, sort: number): SpecialtySeed => ({
  slug, name, name_ar, region, status: 'requested', modules: [], summary, summary_ar, sort,
});

export const SPECIALTIES: SpecialtySeed[] = [
  {
    slug: 'dentistry', name: 'Dentistry', name_ar: 'طب الأسنان', region: 'teeth', status: 'available', modules: DENTAL, featured: true, sort: 10,
    summary: 'Charting, treatment plans, periodontal exams and billing for dental clinics.',
    summary_ar: 'مخطط الأسنان وخطط العلاج وفحوصات اللثة والفوترة لعيادات الأسنان.',
    coverage: [
      ...CORE,
      line('dental_chart', 'Dental chart', 'مخطط الأسنان'),
      line('perio', 'Periodontal charting', 'مخطط اللثة'),
      line('treatment_plans', 'Treatment plans with phases', 'خطط العلاج بمراحل'),
      ...MONEY_AND_CARE,
    ],
  },
  {
    slug: 'general-dentistry', name: 'General dentistry', name_ar: 'طب الأسنان العام', parent: 'dentistry', region: 'teeth', status: 'available', modules: DENTAL, sort: 10,
    summary: 'Everyday dental care: charting, fillings, extractions and plans.', summary_ar: 'الرعاية اليومية للأسنان: المخطط والحشوات والخلع وخطط العلاج.',
    coverage: [
      ...CORE,
      line('dental_chart', 'Dental chart', 'مخطط الأسنان'),
      line('treatment_plans', 'Treatment plans with phases', 'خطط العلاج بمراحل'),
      ...MONEY_AND_CARE,
    ],
  },
  {
    slug: 'periodontics', name: 'Periodontics', name_ar: 'أمراض اللثة', parent: 'dentistry', region: 'gums', status: 'available', modules: DENTAL, sort: 20,
    summary: 'Periodontal charting, comparison and research tools.', summary_ar: 'مخطط اللثة والمقارنة وأدوات البحث.',
    coverage: [
      line('appointments', 'Appointments and the day board', 'المواعيد ولوحة اليوم'),
      line('patients', 'Patient files and history', 'ملفات المرضى والتاريخ المرضي'),
      line('perio', 'Periodontal charting and comparison', 'مخطط اللثة والمقارنة'),
      line('dental_chart', 'Dental chart', 'مخطط الأسنان'),
      line('treatment_plans', 'Treatment plans with phases', 'خطط العلاج بمراحل'),
      line('documents', 'X-rays and documents', 'الأشعة والمستندات'),
      line('billing', 'Invoices, payments and VAT', 'الفواتير والمدفوعات وضريبة القيمة المضافة'),
      line('reports', 'Reports and dashboard', 'التقارير ولوحة المتابعة'),
    ],
  },
  {
    slug: 'endodontics', name: 'Endodontics', name_ar: 'علاج الجذور', parent: 'dentistry', region: 'teeth', status: 'partial', modules: ['dental.chart'], sort: 30,
    summary: 'Root canal work on the dental chart.', summary_ar: 'علاج قنوات الجذور على مخطط الأسنان.',
    coverage: [
      { key: 'dental_chart', text: 'Chart and procedures', text_ar: 'المخطط والإجراءات', included: true },
      { text: 'Canal measurements', text_ar: 'قياسات القنوات', included: false },
    ],
  },
  {
    slug: 'prosthodontics', name: 'Prosthodontics', name_ar: 'التركيبات', parent: 'dentistry', region: 'teeth', status: 'partial', modules: ['dental.chart'], sort: 40,
    summary: 'Crowns, bridges and dentures on the chart.', summary_ar: 'التيجان والجسور وأطقم الأسنان على المخطط.',
    coverage: [
      { key: 'treatment_plans', text: 'Chart, bridges and plans', text_ar: 'المخطط والجسور والخطط', included: true },
      { text: 'Lab orders', text_ar: 'طلبات المختبر', included: false },
    ],
  },
  {
    slug: 'orthodontics', name: 'Orthodontics', name_ar: 'تقويم الأسنان', parent: 'dentistry', region: 'teeth', status: 'partial', modules: ['dental.chart'], sort: 50,
    summary: 'Treatment plans and visits for braces and aligners.', summary_ar: 'خطط العلاج والزيارات للتقويم.',
    coverage: [
      { key: 'treatment_plans', text: 'Plans, visits and billing', text_ar: 'الخطط والزيارات والفوترة', included: true },
      { text: 'Cephalometric analysis', text_ar: 'تحليل الأشعة السيفالومترية', included: false },
    ],
  },
  {
    slug: 'oral-surgery', name: 'Oral surgery', name_ar: 'جراحة الفم', parent: 'dentistry', region: 'jaw', status: 'partial', modules: ['dental.chart'], sort: 60,
    summary: 'Extractions and surgical procedures on the chart.', summary_ar: 'الخلع والإجراءات الجراحية على المخطط.',
    coverage: [
      { key: 'dental_chart', text: 'Chart and procedures', text_ar: 'المخطط والإجراءات', included: true },
      { text: 'Implant planning', text_ar: 'تخطيط الزراعة', included: false },
    ],
  },
  {
    slug: 'pediatric-dentistry', name: 'Pediatric dentistry', name_ar: 'أسنان الأطفال', parent: 'dentistry', region: 'teeth', status: 'partial', modules: ['dental.chart'], sort: 70,
    summary: 'Primary-teeth charting and visits for children.', summary_ar: 'مخطط الأسنان اللبنية وزيارات الأطفال.',
    coverage: [
      { key: 'dental_chart', text: 'Primary-teeth chart', text_ar: 'مخطط الأسنان اللبنية', included: true },
      { text: 'Growth tracking', text_ar: 'متابعة النمو', included: false },
    ],
  },
  // 038 (MVP v1.34 §27.1 DM2): the second specialty, in beta with design partners (the deploy moves an existing
  // "requested" row the same way — migration 20261023120000_dermatology_module).
  {
    slug: 'dermatology', name: 'Dermatology', name_ar: 'الأمراض الجلدية', region: 'skin', status: 'beta', modules: ['derm.chart'], sort: 100,
    summary: 'Lesion mapping, photo follow-up and biopsy tracking for dermatology clinics — early access with design partners.',
    summary_ar: 'خريطة للآفات الجلدية ومتابعة بالصور وتتبع للخزعات لعيادات الجلدية — وصول مبكر مع عيادات شريكة.',
    coverage: [
      line('skin_map', 'Body map of skin lesions on the standard body sites', 'خريطة الجسم للآفات الجلدية على مواضع الجسم المعتمدة'),
      line('lesion_photos', 'Lesion follow-up with dated photographs, compared side by side', 'متابعة الآفة بصور مؤرخة ومقارنتها جنبًا إلى جنب'),
      line('biopsies', 'Biopsies tracked until the result is recorded and the patient told', 'تتبع الخزعات حتى تسجيل النتيجة وإبلاغ المريض'),
      line('treatment_plans', 'Procedures with their settings and multi-session courses', 'الإجراءات مع إعداداتها والجلسات المتعددة'),
      { text: 'Photo consent and bilingual printouts', text_ar: 'موافقة التصوير ومطبوعات باللغتين', included: true },
    ],
  },
  { slug: 'ophthalmology', name: 'Ophthalmology', name_ar: 'طب العيون', region: 'eyes', status: 'requested', modules: [], sort: 110, summary: '', summary_ar: '' },
  { slug: 'pediatrics', name: 'Pediatrics', name_ar: 'طب الأطفال', region: 'whole-body', status: 'requested', modules: [], sort: 120, summary: '', summary_ar: '' },
  // 033: the not-yet catalogue — demand is measured, nothing is promised.
  requested('cardiology', 'Cardiology', 'أمراض القلب', 'heart', 'Heart and blood-vessel care.', 'رعاية القلب والأوعية الدموية.', 130),
  requested('orthopedics', 'Orthopedics', 'جراحة العظام', 'bones-joints', 'Bones, joints and fractures.', 'العظام والمفاصل والكسور.', 140),
  requested('ent', 'Ear, nose and throat', 'الأنف والأذن والحنجرة', 'ears-nose-throat', 'Ear, nose and throat care.', 'رعاية الأذن والأنف والحنجرة.', 150),
  requested('neurology', 'Neurology', 'طب الأعصاب', 'brain', 'Brain, spine and nerve care.', 'رعاية الدماغ والعمود الفقري والأعصاب.', 160),
  requested('internal-medicine', 'Internal medicine', 'الباطنية', 'whole-body', 'Adult medicine and chronic conditions.', 'طب البالغين والأمراض المزمنة.', 170),
  requested('obstetrics-gynecology', 'Obstetrics and gynecology', 'النساء والولادة', 'pelvis', "Pregnancy and women's health.", 'الحمل وصحة المرأة.', 180),
  requested('urology', 'Urology', 'المسالك البولية', 'kidneys', 'Kidneys and urinary tract.', 'الكلى والمسالك البولية.', 190),
  requested('gastroenterology', 'Gastroenterology', 'الجهاز الهضمي', 'abdomen', 'Digestive system care.', 'رعاية الجهاز الهضمي.', 200),
  requested('pulmonology', 'Pulmonology', 'الأمراض الصدرية', 'lungs', 'Lungs and breathing.', 'الرئتان والتنفس.', 210),
  requested('psychiatry', 'Psychiatry', 'الطب النفسي', 'mind', 'Mental health care.', 'رعاية الصحة النفسية.', 220),
  requested('physiotherapy', 'Physiotherapy', 'العلاج الطبيعي', 'bones-joints', 'Rehabilitation and movement.', 'التأهيل والحركة.', 230),
  requested('general-practice', 'General practice', 'الطب العام', 'whole-body', 'Family and general medicine.', 'طب الأسرة والطب العام.', 240),
];

export const seedRegistry = async (): Promise<void> => {
  const regionIds = new Map<string, string>();
  for (const r of REGIONS) {
    const existing = await repo.findRegionBySlug(r.slug);
    if (existing) {
      regionIds.set(r.slug, existing.id);
      // 033: an anchor only where none was ever set.
      if (existing.anchor_key === null && r.anchor) await repo.fillRegionAnchor(existing.id, r.anchor);
      continue;
    }
    const created = await repo.createRegion({
      slug: r.slug, name: r.name, name_ar: r.name_ar, parent_id: r.parent ? (regionIds.get(r.parent) ?? null) : null, anchor_key: r.anchor, sort_order: r.sort,
    });
    regionIds.set(r.slug, created.id);
  }

  const specialtyIds = new Map<string, string>();
  for (const s of SPECIALTIES) {
    const existing = await repo.findBySlug(s.slug);
    if (existing) {
      specialtyIds.set(s.slug, existing.id);
      // 033: coverage only where the list is still empty.
      if (s.coverage?.length && Array.isArray(existing.coverage) && existing.coverage.length === 0) await repo.fillCoverage(existing.id, s.coverage);
      continue;
    }
    const regionId = regionIds.get(s.region);
    const created = await repo.createSpecialty({
      slug: s.slug,
      name: s.name,
      name_ar: s.name_ar,
      parent_id: s.parent ? (specialtyIds.get(s.parent) ?? null) : null,
      body_region_ids: regionId ? [regionId] : [],
      status: s.status,
      module_keys: s.modules,
      summary: s.summary,
      summary_ar: s.summary_ar,
      coverage: (s.coverage ?? []) as never,
      is_featured: s.featured === true,
      sort_order: s.sort,
    });
    await repo.recordSeededStatus(created.id, s.status);
    specialtyIds.set(s.slug, created.id);
  }
};
