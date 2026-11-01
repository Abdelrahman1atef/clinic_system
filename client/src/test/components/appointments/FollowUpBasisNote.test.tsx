import { describe, it, expect, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import i18n from '../../../i18n';
import { FollowUpBasisNote, followUpBasisText, followUpChipOf } from '../../../components/appointments/FollowUpBasisNote';
import type { FollowUpBasis } from '../../../api/appointments';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

/**
 * 054 (MVP v1.54 FR-005 / FR-011): the alert that says why a visit is a follow-up or a new consultation — which consultation, which
 * doctor, how many follow-ups are used, until when — and the Today chip. Nothing is computed on the client; it only reads `follow_up_basis`.
 */
const anchor = { date: '2026-10-24', appointment_id: 'a1', provider: { id: 'd1', name: 'Dina Doctor', name_ar: 'دينا الطبيبة' } };
const basis = (over: Partial<FollowUpBasis>): FollowUpBasis => ({ reason: 'in_window', anchor, window_ends_on: '2026-11-07', used: 1, allowed: 2, ...over });

describe('follow-up basis note', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('says follow-up with the consultation, the doctor, how many are used and until when', () => {
    const text = followUpBasisText(basis({}), i18n.t, false);
    expect(text).toContain('Follow-up');
    expect(text).toContain('Dina Doctor');
    expect(text).toContain('1 of 2 used');
  });

  it('drops the count when there is no limit', () => {
    expect(followUpBasisText(basis({ allowed: null }), i18n.t, false)).not.toContain('used');
  });

  it.each([
    ['allowance_used', /follow-ups of the consultation on .* are used/],
    ['window_passed', /window of the consultation on .* ended on/],
    ['case_closed', /Dina Doctor marked treatment finished/],
  ] as const)('explains a new consultation: %s', (reason, pattern) => {
    expect(followUpBasisText(basis({ reason, allowed: 2, used: 2 }), i18n.t, false)).toMatch(pattern);
  });

  it('says nothing for a first visit or without a basis', () => {
    expect(followUpBasisText(basis({ reason: 'first_visit', anchor: null }), i18n.t, false)).toBeNull();
    expect(followUpBasisText(null, i18n.t, false)).toBeNull();
  });

  it('renders the alert and the chip titles', () => {
    renderPage(<FollowUpBasisNote basis={basis({})} />, { route: '/x', path: '/x' });
    expect(screen.getByTestId('follow-up-basis')).toHaveTextContent('Dina Doctor');
    expect(followUpChipOf('follow_up', basis({}), i18n.t, false)).toMatchObject({ label: 'Follow-up 1/2', variant: 'info' });
    expect(followUpChipOf('new_consultation', basis({ reason: 'window_passed' }), i18n.t, false)).toMatchObject({ label: 'New consultation', variant: 'warning' });
    expect(followUpChipOf('new_consultation', basis({ reason: 'first_visit', anchor: null }), i18n.t, false)).toBeNull();
  });

  it('reads in Arabic with the doctor named in Arabic', async () => {
    await switchLanguage('ar');
    const text = followUpBasisText(basis({}), i18n.t, true);
    expect(text).toContain('دينا الطبيبة');
    expect(text).toContain('متابعة');
  });
});
