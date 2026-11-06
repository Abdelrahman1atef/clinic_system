import { describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import { ApiError } from '../../api/client';
import { exportErrorMessage } from '../../utils/exportError';
import { switchLanguage } from '../setup';

/** 062 (FR-051): the toast text of a failed export - the translated message, with the reference when the API sent one. */
describe('exportErrorMessage', () => {
  it('is the translated message alone for an error without a reference', async () => {
    await switchLanguage('en');
    expect(exportErrorMessage(new Error('boom'), i18n.t)).toBe('Could not produce the report');
    expect(exportErrorMessage(new ApiError(404, 'missing'), i18n.t)).toBe('Could not produce the report');
    expect(exportErrorMessage('nope', i18n.t)).toBe('Could not produce the report');
  });

  it('adds the reference of an API error', async () => {
    await switchLanguage('en');
    expect(exportErrorMessage(new ApiError(500, 'boom', {}, undefined, 'a1b2c3'), i18n.t)).toBe('Could not produce the report (a1b2c3)');
  });

  it('is translated in Arabic, reference included', async () => {
    await switchLanguage('ar');
    const message = exportErrorMessage(new ApiError(500, 'boom', {}, undefined, 'a1b2c3'), i18n.t);
    expect(message).not.toContain('Could not');
    expect(message.endsWith(' (a1b2c3)')).toBe(true);
    await switchLanguage('en');
  });
});
