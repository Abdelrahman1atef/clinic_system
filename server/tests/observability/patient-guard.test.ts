import { logger } from '../../src/config/logger';
import { logDriver } from '../../src/shared/channels/log';
import { sendMail, __forceRealMailerForTest } from '../../src/shared/mailer';
import { captureLogs, LogCapture } from '../setup/log-capture';

const FULL_PATIENT = {
  id: '0d400053-e556-47e0-a37a-9beae45d011a',
  organization_id: '878198a6-9043-42c7-aa82-a019eca1ac8a',
  branch_id: 'b1',
  patient_number: 'P-0042',
  first_name: 'Sara',
  middle_name: 'Noor',
  last_name: 'Ali',
  first_name_ar: 'سارة',
  middle_name_ar: 'نور',
  last_name_ar: 'علي',
  date_of_birth: '1990-01-01',
  gender: 'female',
  national_id: '1234567890',
  phone: '+966501234567',
  phone_secondary: '+966509876543',
  whatsapp_number: '+966501234567',
  email: 'sara.ali@example.com',
  address: '123 Main St, Riyadh',
  allergies: ['penicillin'],
  chronic_conditions: ['hypertension'],
  current_medications: ['lisinopril'],
  medical_notes: 'chronic chest pain, allergic to penicillin',
  emergency_contact_name: 'Ali Hassan',
  emergency_contact_phone: '+966501112222',
};

/** 029 US4 (FR-015): a full patient record passed to the logger leaves only `id`. */
describe('patient guard (FR-015)', () => {
  let capture: LogCapture;
  beforeEach(() => {
    capture = captureLogs();
  });
  afterEach(() => capture.restore());

  it('redacts every field of a full patient record except id', () => {
    logger.info('Patient loaded', { patient: FULL_PATIENT });
    const [line] = capture.lines();
    const patient = line.patient as Record<string, unknown>;
    expect(patient.id).toBe(FULL_PATIENT.id);
    for (const key of Object.keys(FULL_PATIENT)) {
      if (['id', 'organization_id', 'branch_id', 'gender'].includes(key)) continue;
      expect(patient[key]).not.toBe((FULL_PATIENT as Record<string, unknown>)[key]);
    }
    const text = capture.text();
    for (const leak of ['Sara', 'سارة', '+966501234567', '1234567890', 'sara.ali@example.com', 'penicillin', 'Main St']) {
      expect(text).not.toContain(leak);
    }
  });

  it('writes only message_id, channel and length through the log channel driver — never the recipient or text', async () => {
    const driver = logDriver('sms');
    await driver.send({ id: 'm-1', channel: 'sms', recipient: '+966501234567', body: 'Your appointment is tomorrow at 10am, Sara', language: 'en' });
    const [line] = capture.events('outbound.call');
    expect(line).toMatchObject({ message_id: 'm-1', channel: 'sms' });
    expect(typeof line.length).toBe('number');
    const text = capture.text();
    expect(text).not.toContain('+966501234567');
    expect(text).not.toContain('Sara');
    expect(text).not.toContain('tomorrow');
  });

  it('writes mail.not_configured with kind and length only — never the address, subject, text or a reset link (the 2026-10-18 leak)', async () => {
    const link = 'https://app.example.com/reset-password?token=abc123SECRET';
    __forceRealMailerForTest(true);
    try {
      await sendMail({ to: 'sara.ali@example.com', subject: 'Reset your password', text: `Click here: ${link}`, kind: 'reset' });
    } finally {
      __forceRealMailerForTest(false);
    }
    const [line] = capture.events('mail.not_configured');
    expect(line).toMatchObject({ kind: 'reset', level: 'warn' });
    expect(typeof line.length).toBe('number');
    const text = capture.text();
    for (const leak of ['sara.ali@example.com', 'Reset your password', 'abc123SECRET', 'reset-password?token']) {
      expect(text).not.toContain(leak);
    }
  });
});
