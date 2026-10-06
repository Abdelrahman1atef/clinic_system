import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { DictationControl } from '../../../../components/perio/dictation/DictationControl';
import { renderPage } from '../../../render';
import { adminUser } from '../../../mocks/api';
import i18n from '../../../../i18n';
import { resetPreferences } from '../../../../preferences/store';

/**
 * Spec §10 FR-070 (021 US10, research R24, T099): the dictation control's gating — organisation setting, user
 * preference and browser support, in that order — and the Arabic-session help text.
 */
vi.mock('../../../../components/perio/dictation/useDictation', () => ({
  isDictationSupported: vi.fn(() => true),
  useDictation: vi.fn(() => ({ supported: true, listening: false, onDevice: true, start: vi.fn(), stop: vi.fn() })),
}));

const userWith = (voiceDictationEnabled: boolean, userWantsIt = false) => ({
  ...adminUser,
  organization: { id: 'org1', name: 'Clinic', name_ar: null, voice_dictation_enabled: voiceDictationEnabled },
  preferences: userWantsIt ? { voice_dictation: true } : {},
});

beforeEach(() => {
  resetPreferences();
  i18n.changeLanguage('en');
});

describe('<DictationControl>', () => {
  it('is hidden when the organisation has not enabled it, even if the user turned their own preference on', () => {
    renderPage(<DictationControl onAction={vi.fn()} />, { user: userWith(false, true) as never });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is hidden when the browser is unsupported', async () => {
    const mod = await import('../../../../components/perio/dictation/useDictation');
    (mod.isDictationSupported as ReturnType<typeof vi.fn>).mockReturnValueOnce(false);
    renderPage(<DictationControl onAction={vi.fn()} />, { user: userWith(true, true) as never });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is hidden until the user turns their own preference on, then shows the control', () => {
    renderPage(<DictationControl onAction={vi.fn()} />, { user: userWith(true, false) as never });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows the control once both the organisation and the user have turned it on', () => {
    renderPage(<DictationControl onAction={vi.fn()} />, { user: userWith(true, true) as never });
    expect(screen.getByRole('button', { name: 'Voice dictation' })).toBeInTheDocument();
  });

  it('states that English commands are still recognised with an Arabic interface, in the help text', async () => {
    await i18n.changeLanguage('ar');
    renderPage(<DictationControl onAction={vi.fn()} />, { user: userWith(true, true) as never });
    const button = screen.getByRole('button');
    act(() => fireEvent.mouseEnter(button));
    expect(screen.getByText(/English commands are recognised|يتم التعرف على الأوامر الإنجليزية/)).toBeInTheDocument();
  });
});
