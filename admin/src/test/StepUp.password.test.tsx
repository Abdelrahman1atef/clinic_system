import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from './render';
import { switchLanguage, t } from './setup';
import { useStepUp } from '../components/StepUpDialog';
import * as passkeyApi from '../api/passkeys';

vi.mock('../api/passkeys');
vi.mock('../api/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/auth')>();
  return { ...actual, stepUp: vi.fn() };
});

const Trigger = () => {
  const { ask } = useStepUp();
  return (
    <button type="button" onClick={() => void ask()}>
      Delete the clinic
    </button>
  );
};

describe('<StepUpDialog> password visibility', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(passkeyApi.isSupported).mockReturnValue(false);
  });

  it('starts hidden and reveals the re-entered password with its own control', async () => {
    renderPage(<Trigger />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete the clinic' }));
    const password = (await screen.findByLabelText(new RegExp(t('stepup.password_label')))) as HTMLInputElement;
    expect(password.type).toBe('password');

    await userEvent.type(password, 'Operator-Pass1');
    await userEvent.click(screen.getByRole('button', { name: t('ui.input.show_password') }));
    expect(password.type).toBe('text');
    expect(password.value).toBe('Operator-Pass1');
  });
});
