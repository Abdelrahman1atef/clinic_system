import { followUpOf, hasStatementSlot, prefillFromVisit, renderWording, statementIn, windowOpen } from '../../src/modules/visit-document/visit-document.rules';
import { SEED_WORDING } from '../../src/modules/visit-document/visit-document.seed';
import { DOCUMENT_KINDS, NOT_A_SICK_LEAVE_AR, NOT_A_SICK_LEAVE_EN, TEMPLATE_KINDS } from '../../src/modules/visit-document/visit-document.constants';

/** v1.63.14 (MVP §29): the pure rules of the visit documents, and what the seeded wording and the constants must never say. */
describe('visit document rules', () => {
  const TZ = 'Asia/Riyadh';

  it('the window: in progress, or completed on the same local day - never yesterday, never cancelled', () => {
    const now = new Date('2026-11-06T09:00:00Z');
    const day = new Date('2026-11-06T00:00:00Z');
    expect(windowOpen({ status: 'in_progress', encounter_date: day, end_time: null }, TZ, now)).toBe(true);
    expect(windowOpen({ status: 'completed', encounter_date: day, end_time: new Date('2026-11-06T06:00:00Z') }, TZ, now)).toBe(true);
    expect(windowOpen({ status: 'completed', encounter_date: day, end_time: new Date('2026-11-05T10:00:00Z') }, TZ, now)).toBe(false);
    expect(windowOpen({ status: 'cancelled', encounter_date: day, end_time: null }, TZ, now)).toBe(false);
  });

  it('renders the wording: a known placeholder is filled, an empty one and an unknown one leave nothing, blank runs are tightened', () => {
    const out = renderWording('Hello {{patient_name}}.\n\n{{follow_up_date}}\n\n\n\n{{nothing_here}}Bye {{ doctor_name }}.', { patient_name: 'Sara', doctor_name: 'Dr Kim' });
    expect(out).toBe('Hello Sara.\n\nBye Dr Kim.');
    expect(out).not.toContain('{{');
  });

  it('a medical report wording must keep the statement slot', () => {
    expect(hasStatementSlot(SEED_WORDING.medical_report.body_en)).toBe(true);
    expect(hasStatementSlot(SEED_WORDING.medical_report.body_ar)).toBe(true);
    expect(hasStatementSlot('No slot here')).toBe(false);
  });

  it('the doctor text of one language stands in both framings', () => {
    expect(statementIn('English text', 'نص عربي')).toBe('English text');
    expect(statementIn(null, 'نص عربي')).toBe('نص عربي');
    expect(statementIn('  ', 'only the other')).toBe('only the other');
  });

  it('prefills the report from the visit: complaint, diagnoses and the completed procedures', () => {
    const visit = {
      chief_complaint: 'Pain',
      diagnoses: [{ name: 'Caries', name_ar: 'تسوس', kind: 'diagnosis' }, { name: 'Swelling', name_ar: null, kind: 'sign' }],
      procedures: [{ name: 'Filling', tooth_number: 36, status: 'completed' }, { name: 'X-ray', tooth_number: null, status: 'cancelled' }],
    };
    const labels = { complaint: 'Complaint', diagnoses: 'Diagnosis', procedures: 'Procedures', tooth: 'tooth' };
    expect(prefillFromVisit(visit, 'en', labels)).toBe('Complaint: Pain\nDiagnosis: Caries\nProcedures: Filling (tooth 36)');
    expect(prefillFromVisit(visit, 'ar', labels)).toContain('تسوس');
    expect(prefillFromVisit({ chief_complaint: null, diagnoses: [], procedures: [] }, 'en', labels)).toBe('');
  });

  it('the review notice date: the visit\'s own, else the later booked appointment, else nothing', () => {
    const next = { date: new Date('2026-11-20T00:00:00Z'), start_time: '09:30' };
    expect(followUpOf({ follow_up_date: new Date('2026-11-13T00:00:00Z'), follow_up_notes: ' Check ' }, next)).toEqual({ date: '2026-11-13', time: null, reason: 'Check', source: 'visit' });
    expect(followUpOf({ follow_up_date: null, follow_up_notes: null }, next)).toEqual({ date: '2026-11-20', time: '09:30', reason: null, source: 'appointment' });
    expect(followUpOf({ follow_up_date: null, follow_up_notes: null }, null)).toBeNull();
  });

  it('only issues medical reports and rest recommendations, with no statutory sick leave document', () => {
    expect([...DOCUMENT_KINDS]).toEqual(['medical_report', 'medical_rest_recommendation']);
    expect([...TEMPLATE_KINDS]).toEqual(['medical_report', 'review_notice']);
    const printed = JSON.stringify([SEED_WORDING, NOT_A_SICK_LEAVE_EN, NOT_A_SICK_LEAVE_AR]);
    expect(printed).not.toMatch(/rest days?|sick leave certificate|is granted|ministry|seha|sehhaty/i);
    expect(NOT_A_SICK_LEAVE_EN).toMatch(/not a sick leave/i);
    expect(NOT_A_SICK_LEAVE_AR).toContain('ليس إجازة مرضية');
  });
});
