import type * as reportsApi from '../../../api/reports';

/**
 * 025: report answers of the client tests, shaped as contracts/endpoints.md (US1 dashboard, US2 revenue).
 */

export const GENERATED_AT = '2026-10-08T07:42:00.000Z';

export const dashboardAnswer = (over: Partial<reportsApi.DashboardAnswer> = {}): reportsApi.DashboardAnswer => ({
  date: '2026-10-08',
  branch_id: 'br1',
  generated_at: GENERATED_AT,
  scope: 'all',
  currency: 'SAR',
  appointments: { total: 11, upcoming_next_hour: 2, waiting: 2, in_chair: 1, completed: 3, cancelled: 1, no_show: 1, rescheduled: 1, new_consultations: 4, follow_ups: 6 },
  patients: { new_today: 2 },
  money: {
    revenue_today: { total: '1700.00', patients: '700.00', insurers: '1000.00' },
    outstanding: '650.00',
    overdue: '200.00',
    insurers_owe: '3400.00',
    month_to_date: { from: '2026-10-01', to: '2026-10-08', net_billed: '18250.00', collected: '15020.00', collection_ratio: 0.823 },
  },
  ...over,
});

const figures = (over: Partial<reportsApi.MoneyFigures> = {}): reportsApi.MoneyFigures => ({
  billed: '0.00', vat: '0.00', credit_notes: '0.00', net_billed: '0.00', collected_patients: '0.00', collected_insurers: '0.00', collected: '0.00', collection_ratio: null,
  ...over,
});

const meta = (over: Partial<reportsApi.ReportMeta> = {}): reportsApi.ReportMeta => ({
  generated_at: GENERATED_AT,
  scope: 'all',
  currency: 'SAR',
  filters: { from: '2026-10-01', to: '2026-10-03', group_by: 'day', branch_id: null, provider_id: null },
  comparison: { from: '2026-09-01', to: '2026-09-03' },
  ...over,
});

/** Three days of October: 1 Oct billed 1 000, 2 Oct collected 500, 3 Oct nothing. */
export const revenueAnswer = (over: Partial<reportsApi.RevenueAnswer> = {}): reportsApi.RevenueAnswer => ({
  ...meta(),
  totals: figures({
    billed: '1150.00', vat: '150.00', credit_notes: '50.00', net_billed: '1100.00', collected_patients: '500.00', collected_insurers: '300.00', collected: '800.00', collection_ratio: 0.7273,
  }),
  previous: figures({ billed: '1000.00', vat: '130.43', net_billed: '1000.00', collected_patients: '500.00', collected_insurers: '0.00', collected: '500.00', collection_ratio: 0.5 }),
  rows: [
    { period: '2026-10-01', from: '2026-10-01', to: '2026-10-01', ...figures({ billed: '1150.00', vat: '150.00', net_billed: '1150.00', collection_ratio: 0 }) },
    { period: '2026-10-02', from: '2026-10-02', to: '2026-10-02', ...figures({ credit_notes: '50.00', net_billed: '-50.00', collected_patients: '500.00', collected_insurers: '300.00', collected: '800.00' }) },
    { period: '2026-10-03', from: '2026-10-03', to: '2026-10-03', ...figures() },
  ],
  by_method: {
    methods: [
      { method: 'cash', received: '400.00', refunded: '0.00', net: '400.00' },
      { method: 'card', received: '100.00', refunded: '0.00', net: '100.00' },
      { method: 'bank_transfer', received: '0.00', refunded: '0.00', net: '0.00' },
      { method: 'other', received: '0.00', refunded: '0.00', net: '0.00' },
    ],
    insurers: '300.00',
    total: '800.00',
  },
  ...over,
});

export const SARA = { id: '33333333-3333-4333-8333-333333333333', name: 'Sara Ali', name_ar: 'سارة علي', is_active: true };
export const OMAR = { id: '44444444-4444-4444-8444-444444444444', name: 'Omar Hasan', name_ar: null, is_active: false };

export const byDoctorAnswer = (over: Partial<reportsApi.ByDoctorAnswer> = {}): reportsApi.ByDoctorAnswer => ({
  ...meta(),
  rows: [
    { provider: SARA, visits: 4, billed: '900.00', credit_notes: '50.00', net_billed: '850.00', collected_patients: '400.00', per_visit: '212.50' },
    { provider: OMAR, visits: 0, billed: '200.00', credit_notes: '0.00', net_billed: '200.00', collected_patients: '0.00', per_visit: null },
  ],
  not_linked: { billed: '50.00', credit_notes: '0.00', net_billed: '50.00', collected_patients: '100.00' },
  insurers: { collected: '300.00' },
  totals: { visits: 4, billed: '1150.00', credit_notes: '50.00', net_billed: '1100.00', collected_patients: '500.00', collected: '800.00' },
  ...over,
});

export const byServiceAnswer = (over: Partial<reportsApi.ByServiceAnswer> = {}): reportsApi.ByServiceAnswer => ({
  ...meta(),
  group: 'service',
  rows: [
    {
      key: 'svc:s1', kind: 'service', service: { id: 's1', name: 'Composite filling', name_ar: 'حشوة تجميلية' },
      category: { id: 'c1', name: 'Restorative', name_ar: 'ترميمي' }, quantity: 6, amount: '600.00', share: 0.6,
    },
    { key: 'cat:new_consultation', kind: 'consultation', visit_category: 'new_consultation', quantity: 3, amount: '300.00', share: 0.3 },
    { key: 'desc:Night guard', kind: 'description', description: 'Night guard', quantity: 1, amount: '100.00', share: 0.1 },
  ],
  subtotal: '1000.00',
  invoice_discounts: '0.00',
  vat: '150.00',
  credit_notes: '-50.00',
  net_billed: '1100.00',
  ...over,
});

const buckets = (over: Partial<reportsApi.AgeBuckets> = {}): reportsApi.AgeBuckets => ({
  not_due: '0.00', d1_30: '0.00', d31_60: '0.00', d61_90: '0.00', over_90: '0.00', ...over,
});

export const OWING_SARA = { id: 'p1', patient_number: 'P-00012', name: 'Sara Ali', name_ar: 'سارة علي', phone: '+966500000001' };
export const OWING_OMAR = { id: 'p2', patient_number: 'P-00020', name: 'Omar Hasan', name_ar: null, phone: '+966500000002' };

/** US3: Sara owes 1 200 (over 90 days), Omar 300 (not yet due) with a credit due of 30; one patient below the minimum. */
export const outstandingAnswer = (over: Partial<reportsApi.OutstandingAnswer> = {}): reportsApi.OutstandingAnswer => ({
  generated_at: GENERATED_AT,
  scope: 'all',
  currency: 'SAR',
  filters: { branch_id: null, min_balance: '0.01' },
  items: [
    {
      patient: OWING_SARA, invoices: 2, outstanding: '1200.00', buckets: buckets({ over_90: '1200.00' }),
      oldest_due_date: '2026-07-05', last_payment_date: '2026-08-01', credit_due: '0.00',
    },
    {
      patient: OWING_OMAR, invoices: 1, outstanding: '300.00', buckets: buckets({ not_due: '300.00' }),
      oldest_due_date: '2026-10-13', last_payment_date: null, credit_due: '30.00',
    },
  ],
  total: 2,
  skip: 0,
  take: 20,
  totals: { patients: 2, outstanding: '1500.00', buckets: buckets({ not_due: '300.00', over_90: '1200.00' }) },
  below_minimum: { patients: 0, amount: '0.00' },
  credit_due: { patients: 1, amount: '30.00' },
  insurers_owe: '400.00',
  ...over,
});

/** US4: October 1–3 — 95 appointments, 80 settled (8 no-shows, 12 cancelled), 5 moves, 2 not closed; two doctors. */
export const appointmentsAnswer = (over: Partial<reportsApi.AppointmentsAnswer> = {}): reportsApi.AppointmentsAnswer => ({
  ...meta(),
  by_status: { scheduled: 11, confirmed: 4, awaiting_payment: 0, checked_in: 1, in_progress: 1, completed: 58, cancelled: 12, no_show: 8 },
  total: 95,
  rescheduled: 5,
  settled: 80,
  not_closed: 2,
  no_show_rate: 0.1,
  cancellation_rate: 0.15,
  previous: { total: 88, no_show_rate: 0.125, cancellation_rate: 0.1136 },
  reminders: { available: true, since: '2026-10-08', reminded: 50, reminded_no_show_rate: 0.04, not_reminded: 30, not_reminded_no_show_rate: 0.2 },
  by_provider: [
    { provider: SARA, total: 54, completed: 28, cancelled: 6, no_show: 5, rescheduled: 3, settled: 39, no_show_rate: 0.1282, cancellation_rate: 0.1538 },
    { provider: OMAR, total: 41, completed: 30, cancelled: 6, no_show: 3, rescheduled: 2, settled: 41, no_show_rate: 0.0732, cancellation_rate: 0.1463 },
  ],
  trend: [
    { period: '2026-10-01', from: '2026-10-01', to: '2026-10-01', total: 40, completed: 30, cancelled: 6, no_show: 3 },
    { period: '2026-10-02', from: '2026-10-02', to: '2026-10-02', total: 40, completed: 28, cancelled: 6, no_show: 5 },
    { period: '2026-10-03', from: '2026-10-03', to: '2026-10-03', total: 15, completed: 0, cancelled: 0, no_show: 0 },
  ],
  ...over,
});

export const MISSED_ALI = { id: 'p7', patient_number: 'P-00070', name: 'Ali Saleh', name_ar: 'علي صالح', phone: '+966500000007' };
export const MISSED_HUDA = { id: 'p8', patient_number: 'P-00080', name: 'Huda Nasser', name_ar: null, phone: '+966500000008' };

/** US4: two no-shows — Ali's (4 in all) not rebooked, Huda's rebooked on 12 October. */
export const noShowsAnswer = (over: Partial<reportsApi.NoShowsAnswer> = {}): reportsApi.NoShowsAnswer => ({
  ...meta(),
  items: [
    {
      appointment: { id: 'a1', appointment_number: 'APT-00321', date: '2026-10-03', start_time: '10:30' },
      patient: { ...MISSED_ALI, no_show_count: 4 },
      provider: { id: SARA.id, name: SARA.name, name_ar: SARA.name_ar },
      rebooked_by: null,
    },
    {
      appointment: { id: 'a2', appointment_number: 'APT-00300', date: '2026-10-01', start_time: '09:00' },
      patient: { ...MISSED_HUDA, no_show_count: 1 },
      provider: { id: OMAR.id, name: OMAR.name, name_ar: OMAR.name_ar },
      rebooked_by: { id: 'a9', appointment_number: 'APT-00340', date: '2026-10-12', status: 'confirmed' },
    },
  ],
  total: 2,
  skip: 0,
  take: 20,
  repeat_patients: [{ patient: MISSED_ALI, no_show_count: 4, last_no_show_date: '2026-10-03' }],
  ...over,
});

/** US5: 40 seen (12 new), 15 registrations (9 converted) — two sources shown, the rest zeros. */
export const patientsAnswer = (over: Partial<reportsApi.PatientsAnswer> = {}): reportsApi.PatientsAnswer => ({
  ...meta(),
  seen: 40,
  new: 12,
  returning: 28,
  registrations: 15,
  converted: 9,
  previous: { seen: 36, new: 9, returning: 27, registrations: 11 },
  trend: [
    { period: '2026-10-01', from: '2026-10-01', to: '2026-10-01', seen: 14, new: 4, returning: 10 },
    { period: '2026-10-02', from: '2026-10-02', to: '2026-10-02', seen: 20, new: 5, returning: 15 },
    { period: '2026-10-03', from: '2026-10-03', to: '2026-10-03', seen: 9, new: 3, returning: 6 },
  ],
  acquisition: [
    { source: 'walk_in', count: 0, share: 0, converted: 0 },
    { source: 'social_media', count: 6, share: 0.4, converted: 4 },
    { source: 'referral', count: 4, share: 0.2667, converted: 3 },
    { source: 'insurance', count: 0, share: 0, converted: 0 },
    { source: 'advertising', count: 0, share: 0, converted: 0 },
    { source: 'other', count: 0, share: 0, converted: 0 },
    { source: 'not_recorded', count: 5, share: 0.3333, converted: 2 },
  ],
  // 026 (D22, FR-051): imported patients — a small, deterministic fixture (the tab's own test adds a value when it matters).
  imported: { total: 0, rows: [] },
  ...over,
});

export const byCategoryAnswer = (): reportsApi.ByServiceAnswer =>
  byServiceAnswer({
    group: 'category',
    rows: [
      { key: 'category:c1', kind: 'category', category: { id: 'c1', name: 'Restorative', name_ar: 'ترميمي' }, quantity: 6, amount: '600.00', share: 0.6 },
      { key: 'category:none', kind: 'category', category: null, quantity: 1, amount: '100.00', share: 0.1 },
      { key: 'cat:new_consultation', kind: 'consultation', visit_category: 'new_consultation', quantity: 3, amount: '300.00', share: 0.3 },
    ],
  });

/** 079 WP-13 T081-01: the composed overview as the dashboard receives it - one period figure and one balance, so both label rules are exercised. */
export const overviewAnswer = (over: Partial<reportsApi.OverviewAnswer> = {}): reportsApi.OverviewAnswer => ({
  generated_at: '2026-12-26T07:00:00.000Z',
  scope: 'all',
  currency: 'SAR',
  filters: { from: '2026-12-01', to: '2026-12-26', branch_id: 'branch-1' },
  figures: {
    'totals.collected': { value: '115.00', source: 'revenue', level: 'branch', branch_id: 'branch-1', window: { from: '2026-12-01', to: '2026-12-26' } },
    'totals.outstanding': { value: '100.00', source: 'outstanding', level: 'branch', branch_id: 'branch-1', window: null },
  },
  ...over,
});
