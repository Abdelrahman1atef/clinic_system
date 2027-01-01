import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from './render';
import { switchLanguage, t } from './setup';
import ChannelCredentialsDialog from '../components/ChannelCredentialsDialog';
import type { ChannelName } from '../api/tenants';

vi.mock('../api/tenants');

/** #1251: the credentials are pasted secrets nobody can check by retyping, so each one can be shown while it is typed. */
const view = (channel: ChannelName) =>
  renderPage(<ChannelCredentialsDialog open channel={channel} current={undefined} onClose={() => undefined} onSave={async () => undefined} />);

const toggle = (index: number) => screen.getAllByRole('button', { name: t('ui.input.show_password') })[index];

describe('<ChannelCredentialsDialog> password visibility', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
  });

  it('reveals the WhatsApp access token without touching the app secret', async () => {
    view('whatsapp');
    const token = screen.getByLabelText(new RegExp(t('channels.access_token'))) as HTMLInputElement;
    const secret = screen.getByLabelText(new RegExp(t('channels.app_secret'))) as HTMLInputElement;
    expect(token.type).toBe('password');
    expect(secret.type).toBe('password');

    await userEvent.type(token, 'EAAG-token');
    await userEvent.click(toggle(0));
    expect(token.type).toBe('text');
    expect(token.value).toBe('EAAG-token');
    expect(secret.type).toBe('password');
  });

  it('reveals the WhatsApp app secret', async () => {
    view('whatsapp');
    const secret = screen.getByLabelText(new RegExp(t('channels.app_secret'))) as HTMLInputElement;
    await userEvent.type(secret, 'shh-secret');
    await userEvent.click(toggle(1));
    expect(secret.type).toBe('text');
    expect(secret.value).toBe('shh-secret');
    expect(screen.getByRole('button', { name: t('ui.input.hide_password') })).toBeInTheDocument();
  });

  it('reveals the SMS API key', async () => {
    view('sms');
    const key = screen.getByLabelText(new RegExp(t('channels.api_key'))) as HTMLInputElement;
    expect(key.type).toBe('password');
    await userEvent.type(key, 'sms-key-123');
    await userEvent.click(toggle(0));
    expect(key.type).toBe('text');
    expect(key.value).toBe('sms-key-123');
  });

  it('reveals the SMTP password', async () => {
    view('email');
    const password = screen.getByLabelText(new RegExp(t('channels.smtp_password'))) as HTMLInputElement;
    expect(password.type).toBe('password');
    await userEvent.type(password, 'mail-pass-1');
    await userEvent.click(toggle(0));
    expect(password.type).toBe('text');
    expect(password.value).toBe('mail-pass-1');
    await userEvent.click(screen.getByRole('button', { name: t('ui.input.hide_password') }));
    expect(password.type).toBe('password');
  });
});
