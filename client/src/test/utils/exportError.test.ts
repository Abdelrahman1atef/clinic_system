import { describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import { ApiError } from '../../api/client';
import { exportErrorMessage } from '../../utils/exportError';
import { switchLanguage } from '../setup';

/** 062 (FR-051): the toast text of a failed export - the translated message, the API's own reason, and the reference. */
describe('exportErrorMessage', () => {
  it('is the translated message alone for an error the API never answered', async () => {
    await switchLanguage('en');
    expect(exportErrorMessage(new Error('boom'), i18n.t)).toBe('Could not produce the report');
    expect(exportErrorMessage('nope', i18n.t)).toBe('Could not produce the report');
  });

  it('keeps the reason the API gave for a refusal it could name', async () => {
    await switchLanguage('en');
    expect(exportErrorMessage(new ApiError(404, 'The payment was not found'), i18n.t)).toBe('Could not produce the report: The payment was not found');
    expect(exportErrorMessage(new ApiError(404, 'The payment was not found', {}, undefined, 'a1b2c3'), i18n.t)).toBe(
      'Could not produce the report: The payment was not found (a1b2c3)'
    );
  });

  it('adds the reference of a server error, whose message is the client\'s own line', async () => {
    await switchLanguage('en');
    expect(exportErrorMessage(new ApiError(500, 'boom', {}, undefined, 'a1b2c3'), i18n.t)).toBe('Could not produce the report (a1b2c3)');
  });

  it('does not repeat a reference the server already put in its sentence', async () => {
    await switchLanguage('en');
    const message = exportErrorMessage(new ApiError(409, 'An unexpected error occurred. Reference: a1b2c3', {}, undefined, 'a1b2c3'), i18n.t);
    expect(message).toBe('Could not produce the report (a1b2c3)');
  });

  it('is translated in Arabic, reason and reference included', async () => {
    await switchLanguage('ar');
    const refused = exportErrorMessage(new ApiError(404, 'الدفعة غير موجودة', {}, undefined, 'X0H0VWB0'), i18n.t);
    expect(refused).not.toContain('Could not');
    expect(refused).toContain('الدفعة غير موجودة');
    expect(refused.endsWith(' (X0H0VWB0)')).toBe(true);
    const failed = exportErrorMessage(new ApiError(500, 'boom', {}, undefined, 'a1b2c3'), i18n.t);
    expect(failed.endsWith(' (a1b2c3)')).toBe(true);
    await switchLanguage('en');
  });
});
