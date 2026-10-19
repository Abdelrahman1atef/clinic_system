import type { SpecialtyStatus } from '@prisma/client';
import * as repo from './specialty.repository';

/**
 * 028 US11 (research R10): the starter registry, insert-only by slug — body regions *head-and-neck → mouth → teeth /
 * gums / jaw*, *face*, *eyes*, *skin*, *whole body*; Dentistry and its sub-specialties; dermatology, ophthalmology and
 * pediatrics as *requested*. An existing row is never changed, so the operator's edits survive every run.
 */
export interface RegionSeed { slug: string; name: string; name_ar: string; parent?: string; sort: number }

export const REGIONS: RegionSeed[] = [
  { slug: 'head-and-neck', name: 'Head and neck', name_ar: 'الرأس والرقبة', sort: 10 },
  { slug: 'mouth', name: 'Mouth', name_ar: 'الفم', parent: 'head-and-neck', sort: 10 },
  { slug: 'teeth', name: 'Teeth', name_ar: 'الأسنان', parent: 'mouth', sort: 10 },
  { slug: 'gums', name: 'Gums', name_ar: 'اللثة', parent: 'mouth', sort: 20 },
  { slug: 'jaw', name: 'Jaw', name_ar: 'الفك', parent: 'mouth', sort: 30 },
  { slug: 'face', name: 'Face', name_ar: 'الوجه', sort: 20 },
  { slug: 'eyes', name: 'Eyes', name_ar: 'العيون', sort: 30 },
  { slug: 'skin', name: 'Skin', name_ar: 'الجلد', sort: 40 },
  { slug: 'whole-body', name: 'Whole body', name_ar: 'الجسم كله', sort: 50 },
];

export interface SpecialtySeed {
  slug: string; name: string; name_ar: string; parent?: string; region: string; status: SpecialtyStatus; modules: string[];
  summary: string; summary_ar: string; coverage?: { text: string; text_ar: string; included: boolean }[]; featured?: boolean; sort: number;
}

const DENTAL = ['dental.chart', 'dental.perio'];

export const SPECIALTIES: SpecialtySeed[] = [
  {
    slug: 'dentistry', name: 'Dentistry', name_ar: 'طب الأسنان', region: 'teeth', status: 'available', modules: DENTAL, featured: true, sort: 10,
    summary: 'Charting, treatment plans, periodontal exams and billing for dental clinics.',
    summary_ar: 'مخطط الأسنان وخطط العلاج وفحوصات اللثة والفوترة لعيادات الأسنان.',
  },
  {
    slug: 'general-dentistry', name: 'General dentistry', name_ar: 'طب الأسنان العام', parent: 'dentistry', region: 'teeth', status: 'available', modules: DENTAL, sort: 10,
    summary: 'Everyday dental care: charting, fillings, extractions and plans.', summary_ar: 'الرعاية اليومية للأسنان: المخطط والحشوات والخلع وخطط العلاج.',
  },
  {
    slug: 'periodontics', name: 'Periodontics', name_ar: 'أمراض اللثة', parent: 'dentistry', region: 'gums', status: 'available', modules: DENTAL, sort: 20,
    summary: 'Periodontal charting, comparison and research tools.', summary_ar: 'مخطط اللثة والمقارنة وأدوات البحث.',
  },
  {
    slug: 'endodontics', name: 'Endodontics', name_ar: 'علاج الجذور', parent: 'dentistry', region: 'teeth', status: 'partial', modules: ['dental.chart'], sort: 30,
    summary: 'Root canal work on the dental chart.', summary_ar: 'علاج قنوات الجذور على مخطط الأسنان.',
    coverage: [
      { text: 'Chart and procedures', text_ar: 'المخطط والإجراءات', included: true },
      { text: 'Canal measurements', text_ar: 'قياسات القنوات', included: false },
    ],
  },
  {
    slug: 'prosthodontics', name: 'Prosthodontics', name_ar: 'التركيبات', parent: 'dentistry', region: 'teeth', status: 'partial', modules: ['dental.chart'], sort: 40,
    summary: 'Crowns, bridges and dentures on the chart.', summary_ar: 'التيجان والجسور وأطقم الأسنان على المخطط.',
    coverage: [
      { text: 'Chart, bridges and plans', text_ar: 'المخطط والجسور والخطط', included: true },
      { text: 'Lab orders', text_ar: 'طلبات المختبر', included: false },
    ],
  },
  {
    slug: 'orthodontics', name: 'Orthodontics', name_ar: 'تقويم الأسنان', parent: 'dentistry', region: 'teeth', status: 'partial', modules: ['dental.chart'], sort: 50,
    summary: 'Treatment plans and visits for braces and aligners.', summary_ar: 'خطط العلاج والزيارات للتقويم.',
    coverage: [
      { text: 'Plans, visits and billing', text_ar: 'الخطط والزيارات والفوترة', included: true },
      { text: 'Cephalometric analysis', text_ar: 'تحليل الأشعة السيفالومترية', included: false },
    ],
  },
  {
    slug: 'oral-surgery', name: 'Oral surgery', name_ar: 'جراحة الفم', parent: 'dentistry', region: 'jaw', status: 'partial', modules: ['dental.chart'], sort: 60,
    summary: 'Extractions and surgical procedures on the chart.', summary_ar: 'الخلع والإجراءات الجراحية على المخطط.',
    coverage: [
      { text: 'Chart and procedures', text_ar: 'المخطط والإجراءات', included: true },
      { text: 'Implant planning', text_ar: 'تخطيط الزراعة', included: false },
    ],
  },
  {
    slug: 'pediatric-dentistry', name: 'Pediatric dentistry', name_ar: 'أسنان الأطفال', parent: 'dentistry', region: 'teeth', status: 'partial', modules: ['dental.chart'], sort: 70,
    summary: 'Primary-teeth charting and visits for children.', summary_ar: 'مخطط الأسنان اللبنية وزيارات الأطفال.',
    coverage: [
      { text: 'Primary-teeth chart', text_ar: 'مخطط الأسنان اللبنية', included: true },
      { text: 'Growth tracking', text_ar: 'متابعة النمو', included: false },
    ],
  },
  { slug: 'dermatology', name: 'Dermatology', name_ar: 'الأمراض الجلدية', region: 'skin', status: 'requested', modules: [], sort: 100, summary: '', summary_ar: '' },
  { slug: 'ophthalmology', name: 'Ophthalmology', name_ar: 'طب العيون', region: 'eyes', status: 'requested', modules: [], sort: 110, summary: '', summary_ar: '' },
  { slug: 'pediatrics', name: 'Pediatrics', name_ar: 'طب الأطفال', region: 'whole-body', status: 'requested', modules: [], sort: 120, summary: '', summary_ar: '' },
];

export const seedRegistry = async (): Promise<void> => {
  const regionIds = new Map<string, string>();
  for (const r of REGIONS) {
    const existing = await repo.findRegionBySlug(r.slug);
    if (existing) {
      regionIds.set(r.slug, existing.id);
      continue;
    }
    const created = await repo.createRegion({
      slug: r.slug, name: r.name, name_ar: r.name_ar, parent_id: r.parent ? (regionIds.get(r.parent) ?? null) : null, sort_order: r.sort,
    });
    regionIds.set(r.slug, created.id);
  }

  const specialtyIds = new Map<string, string>();
  for (const s of SPECIALTIES) {
    const existing = await repo.findBySlug(s.slug);
    if (existing) {
      specialtyIds.set(s.slug, existing.id);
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
