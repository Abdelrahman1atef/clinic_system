import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from './render';
import { switchLanguage } from './setup';
import TenantChannels from '../components/TenantChannels';
import * as tenantsApi from '../api/tenants';
import type { ChannelSetting } from '../api/tenants';
import { ApiError } from '../api/client';

vi.mock('../api/tenants');

const row = (over: Partial<ChannelSetting>): ChannelSetting => ({
  channel: 'whatsapp', provider: 'meta', connection: null, status: 'not_connected', sender: null, marketing_sender: null, reply_to: null, whatsapp_phone_number_id: null,
  whatsapp_business_account_id: null, credentials_hint: null, verified_at: null, last_error: null, last_error_at: null, ...over,
});
const ROWS: ChannelSetting[] = [
  row({ channel: 'whatsapp', status: 'error', connection: 'manual', sender: '+966 50 123 4567', credentials_hint: '…7f3a', last_error: 'Token expired', last_error_at: '2026-10-12T08:00:00Z' }),
  row({ channel: 'sms', provider: 'http', status: 'platform_default' }),
  row({ channel: 'email', provider: 'smtp', status: 'connected', sender: 'clinic@example.com', credentials_hint: '…ab12' }),
];

const WEBHOOK = { url: 'https://clinic.example.com/api/v1/webhooks/whatsapp/abc123', verify_token: 'abc123' };
const view = (canWrite = true, canVerify = true) => renderPage(<TenantChannels tenantId="org-1" canWrite={canWrite} canVerify={canVerify} />);
const cell = (channel: string) => within(screen.getByTestId(`channel-${channel}`));

/** 027 T084 (contracts/ui.md *Channels*, MVP v1.22 §25 P3–P4): the console's channels tab — hints only, role-gated actions, reasons. */
describe('<TenantChannels>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(tenantsApi.channels).mockResolvedValue(ROWS);
  });

  it('shows status, sender, the hint and the last error — never a secret', async () => {
    view();
    expect(await screen.findByTestId('channel-whatsapp')).toHaveTextContent('Needs attention');
    expect(cell('whatsapp').getByText('+966 50 123 4567')).toBeInTheDocument();
    expect(cell('whatsapp').getByText('…7f3a')).toBeInTheDocument();
    expect(cell('whatsapp').getByText(/Token expired/)).toBeInTheDocument();
    expect(cell('sms').getByText('Platform sender')).toBeInTheDocument();
    expect(cell('email').getByText('Connected')).toBeInTheDocument();
  });

  it('offers actions by role: a viewer sees none', async () => {
    view(false, false);
    await screen.findByTestId('channel-whatsapp');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('support may verify but not change credentials', async () => {
    view(false, true);
    await screen.findByTestId('channel-whatsapp');
    expect(cell('whatsapp').getByRole('button', { name: 'Verify' })).toBeInTheDocument();
    expect(cell('whatsapp').queryByRole('button', { name: 'Set credentials' })).not.toBeInTheDocument();
  });

  it('saves credentials write-only: password fields, the stored hint beside them, emptied afterwards', async () => {
    vi.mocked(tenantsApi.saveChannel).mockResolvedValue(row({ channel: 'whatsapp', status: 'not_connected', credentials_hint: '…9z9z', whatsapp_phone_number_id: 'pn-1' }));
    vi.mocked(tenantsApi.channelWebhook).mockResolvedValue(WEBHOOK);
    view();
    await userEvent.click(await within(await screen.findByTestId('channel-whatsapp')).findByRole('button', { name: 'Set credentials' }));
    const dialog = screen.getByRole('dialog');
    const token = within(dialog).getByLabelText(/Access token/);
    expect(token).toHaveAttribute('type', 'password');
    expect(within(dialog).getByText(/Stored: …7f3a/)).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText(/WhatsApp phone number ID/), 'pn-1');
    await userEvent.type(token, 'EAAG-new-token-9z9z');
    await userEvent.type(within(dialog).getByLabelText(/App secret/), 'app-secret-55');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(tenantsApi.saveChannel).toHaveBeenCalledWith('org-1', 'whatsapp', expect.objectContaining({ provider: 'meta', whatsapp_phone_number_id: 'pn-1', credentials: { access_token: 'EAAG-new-token-9z9z', app_secret: 'app-secret-55' } }))
    );
    expect(await screen.findByText('…9z9z')).toBeInTheDocument();
    expect(screen.queryByText('EAAG-new-token-9z9z')).not.toBeInTheDocument();
  });

  it('keeps the dialog open with the server\'s refusal', async () => {
    vi.mocked(tenantsApi.saveChannel).mockRejectedValue(new ApiError(409, 'This WhatsApp number is already connected to another clinic.'));
    view();
    await userEvent.click(await within(await screen.findByTestId('channel-whatsapp')).findByRole('button', { name: 'Set credentials' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/WhatsApp phone number ID/), 'pn-1');
    await userEvent.type(within(dialog).getByLabelText(/Access token/), 'x');
    await userEvent.type(within(dialog).getByLabelText(/App secret/), 'y');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('This WhatsApp number is already connected to another clinic.')).toBeInTheDocument();
  });

  // 044 (MVP v1.42 §25 P20/P23; audit 2026-10-25 MSG-01): a hand-connected number's STOP replies and delivery reports need
  // its app secret and its own webhook address in Meta's dashboard — required, and shown after saving.
  it('requires the app secret of a WhatsApp number before saving', async () => {
    view();
    await userEvent.click(await within(await screen.findByTestId('channel-whatsapp')).findByRole('button', { name: 'Set credentials' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/WhatsApp phone number ID/), 'pn-1');
    await userEvent.type(within(dialog).getByLabelText(/Access token/), 'x');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText(/app secret is required/i)).toBeInTheDocument();
    expect(tenantsApi.saveChannel).not.toHaveBeenCalled();
  });

  it('shows the number\'s webhook address and verify token right after saving it', async () => {
    vi.mocked(tenantsApi.saveChannel).mockResolvedValue({ ...row({ channel: 'whatsapp', connection: 'manual', credentials_hint: '…9z9z' }), webhook: WEBHOOK });
    view();
    await userEvent.click(await within(await screen.findByTestId('channel-whatsapp')).findByRole('button', { name: 'Set credentials' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/WhatsApp phone number ID/), 'pn-1');
    await userEvent.type(within(dialog).getByLabelText(/Access token/), 'x');
    await userEvent.type(within(dialog).getByLabelText(/App secret/), 'y');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    const panel = await screen.findByRole('dialog', { name: 'Webhook of this number' });
    expect(within(panel).getByLabelText('Callback URL')).toHaveValue(WEBHOOK.url);
    expect(within(panel).getByLabelText('Verify token')).toHaveValue(WEBHOOK.verify_token);
    expect(within(panel).getByText(/subscribe to messages/i)).toBeInTheDocument();
  });

  it('shows it again for a hand-connected number — to those who may change credentials only', async () => {
    vi.mocked(tenantsApi.channelWebhook).mockResolvedValue(WEBHOOK);
    view();
    await userEvent.click(await within(await screen.findByTestId('channel-whatsapp')).findByRole('button', { name: 'Webhook' }));
    await waitFor(() => expect(tenantsApi.channelWebhook).toHaveBeenCalledWith('org-1', 'whatsapp'));
    expect(within(await screen.findByRole('dialog', { name: 'Webhook of this number' })).getByLabelText('Callback URL')).toHaveValue(WEBHOOK.url);
  });

  it('offers no webhook button to support or a viewer', async () => {
    view(false, true);
    await screen.findByTestId('channel-whatsapp');
    expect(cell('whatsapp').queryByRole('button', { name: 'Webhook' })).not.toBeInTheDocument();
  });

  it('verifies and shows the new status', async () => {
    vi.mocked(tenantsApi.verifyChannel).mockResolvedValue({ ...ROWS[0], status: 'connected', last_error: null });
    view();
    await userEvent.click(await within(await screen.findByTestId('channel-whatsapp')).findByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(tenantsApi.verifyChannel).toHaveBeenCalledWith('org-1', 'whatsapp'));
    await waitFor(() => expect(cell('whatsapp').getByText('Connected')).toBeInTheDocument());
  });

  it('disables only with a reason', async () => {
    vi.mocked(tenantsApi.disableChannel).mockResolvedValue({ ...ROWS[2], status: 'disabled' });
    view();
    await userEvent.click(await within(await screen.findByTestId('channel-email')).findByRole('button', { name: 'Disable' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Disable' }));
    expect(await within(dialog).findByText('Please give a reason')).toBeInTheDocument();
    expect(tenantsApi.disableChannel).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Abuse reports');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Disable' }));
    await waitFor(() => expect(tenantsApi.disableChannel).toHaveBeenCalledWith('org-1', 'email', 'Abuse reports'));
    await waitFor(() => expect(cell('email').getByText('Disabled')).toBeInTheDocument());
  });

  it('moves a clinic onto the platform sender, and off it, with a reason', async () => {
    vi.mocked(tenantsApi.platformDefault).mockResolvedValue({ ...ROWS[0], status: 'platform_default' });
    view();
    await userEvent.click(await within(await screen.findByTestId('channel-whatsapp')).findByRole('button', { name: 'Use platform sender' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Pilot');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use platform sender' }));
    await waitFor(() => expect(tenantsApi.platformDefault).toHaveBeenCalledWith('org-1', 'whatsapp', true, 'Pilot'));
    expect(await cell('sms').findByRole('button', { name: 'Stop using platform sender' })).toBeInTheDocument();
  });

  it('works in Arabic', async () => {
    await switchLanguage('ar');
    view();
    expect(await screen.findByText('تحتاج إلى انتباه')).toBeInTheDocument();
  });
});
