import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import i18n from '../../i18n';
import { HELP_TOPICS, screenMatches, topicsForRole } from '../../components/help/helpTopics';
import helpEn from '../../../public/locales/en/help.json';
import helpAr from '../../../public/locales/ar/help.json';

/**
 * 026 (R29, D19, FR-054/FR-055, T074): the guide's content is correct and complete —
 * every topic has text in both languages and the metadata to find it; every role's §22 critical-path steps
 * have a topic; every `screens` route pattern is a route that really exists in `App.tsx`.
 */
describe('help guide content (US9)', () => {
  const topicIds = new Set(HELP_TOPICS.map((t) => t.id));
  const enTopicIds = new Set(Object.keys((helpEn as { topics: Record<string, unknown> }).topics));
  const arTopicIds = new Set(Object.keys((helpAr as { topics: Record<string, unknown> }).topics));

  it('the test i18n instance already has the help namespace resources (added in setup.ts)', () => {
    expect(i18n.hasResourceBundle('en', 'help')).toBe(true);
    expect(i18n.hasResourceBundle('ar', 'help')).toBe(true);
  });

  it('every topic id in helpTopics.ts has text in both languages, and vice versa', () => {
    expect([...topicIds].filter((id) => !enTopicIds.has(id))).toEqual([]);
    expect([...topicIds].filter((id) => !arTopicIds.has(id))).toEqual([]);
    expect([...enTopicIds].filter((id) => !topicIds.has(id))).toEqual([]);
    expect([...arTopicIds].filter((id) => !topicIds.has(id))).toEqual([]);
  });

  it('every topic has a title, a summary and at least one numbered step, in both languages', () => {
    for (const id of topicIds) {
      for (const [lang, catalogue] of [['en', helpEn], ['ar', helpAr]] as const) {
        const topic = (catalogue as { topics: Record<string, { title?: string; summary?: string; steps?: string[] }> }).topics[id];
        expect(topic?.title, `${lang}:${id}.title`).toBeTruthy();
        expect(topic?.summary, `${lang}:${id}.summary`).toBeTruthy();
        expect(Array.isArray(topic?.steps) && topic!.steps!.length > 0, `${lang}:${id}.steps`).toBe(true);
      }
    }
  });

  it('every `related` id points at a real topic (no dangling cross-reference)', () => {
    for (const id of enTopicIds) {
      const related = (helpEn as { topics: Record<string, { related?: string[] }> }).topics[id].related ?? [];
      for (const r of related) expect(topicIds.has(r), `${id} → related → ${r}`).toBe(true);
    }
  });

  // The task brief's own coverage table (spec §22 — the critical path each system role performs).
  const requiredByRole: Record<string, string[]> = {
    owner: ['setup_rooms_hours', 'setup_users_roles', 'setup_services', 'read_dashboard', 'review_audit_log', 'import_patients'],
    admin: ['setup_rooms_hours', 'setup_users_roles', 'setup_services', 'read_dashboard', 'review_audit_log', 'import_patients'],
    receptionist: ['register_patient', 'book_appointment', 'confirm_remind', 'check_in_patient', 'book_follow_up', 'issue_invoice', 'take_payment', 'send_payment_reminder'],
    // 051 (MVP v1.49 §9 rule 16): *Record the complaint and notes* and *Record findings* became *Record the diagnosis*.
    doctor: ['open_visit', 'record_diagnosis', 'update_dental_chart', 'create_treatment_plan', 'record_procedures', 'upload_xray', 'complete_visit', 'book_follow_up'],
    assistant: ['record_intake', 'record_symptoms_signs', 'update_dental_chart'],
    accountant: ['issue_invoice', 'take_payment', 'cash_summary', 'read_reports'],
  };

  it.each(Object.entries(requiredByRole))('%s has a topic for every one of their §22 steps', (role, required) => {
    const forRole = new Set(topicsForRole(role).map((t) => t.id));
    const missing = required.filter((id) => !forRole.has(id));
    expect(missing, `${role} is missing: ${missing.join(', ')}`).toEqual([]);
  });

  it('every role, including one with no clinical or financial grant, finds Change password and Report a problem', () => {
    for (const role of ['owner', 'admin', 'doctor', 'assistant', 'receptionist', 'accountant']) {
      const forRole = new Set(topicsForRole(role).map((t) => t.id));
      expect(forRole.has('change_password'), role).toBe(true);
      expect(forRole.has('report_a_problem'), role).toBe(true);
    }
  });

  // Every `screens` pattern must be an actual route `App.tsx` declares (relative, as `<Route path="…">` gives it).
  const appTsx = fs.readFileSync(path.resolve(__dirname, '../../App.tsx'), 'utf8');
  const realRoutes = new Set([...appTsx.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]));

  it('every topic\'s `screens` pattern matches a real route in App.tsx', () => {
    const unknown = HELP_TOPICS.flatMap((t) => t.screens.filter((s) => !realRoutes.has(s)).map((s) => `${t.id} → ${s}`));
    expect(unknown).toEqual([]);
  });

  it('screenMatches: an exact segment matches, a `:param` segment matches anything, a different length does not', () => {
    expect(screenMatches('patients/:id', '/patients/123')).toBe(true);
    expect(screenMatches('patients/:id', 'patients/123')).toBe(true);
    expect(screenMatches('patients/:id', '/patients/123/edit')).toBe(false);
    expect(screenMatches('patients/new', '/patients/new')).toBe(true);
    expect(screenMatches('patients/new', '/patients/123')).toBe(false);
    expect(screenMatches('dashboard', '/dashboard')).toBe(true);
  });
});
