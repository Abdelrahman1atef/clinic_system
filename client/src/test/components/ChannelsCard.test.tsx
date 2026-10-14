import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ChannelsCard from '../../components/messages/ChannelsCard';
import * as communicationApi from '../../api/communication';
import * as sdk from '../../components/messages/facebook-sdk';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/communication');
vi.mock('../../components/messages/facebook-sdk');

const CONFIG = { app_id: 'app-1', config_id: 'cfg-1', graph_version: 'v21.0' };
const items = (whatsapp: Partial<communicationApi.ClinicChannel> = {}): communicationApi.ClinicChannel[] => [
  { channel: 'whatsapp', status: 'not_connected', sender: null, connection: null, last_error: null, ...whatsapp },
  { channel: 'sms', status: 'platform_default', sender: null, connection: null, last_error: null },
  { channel: 'email', status: 'connected', sender: 'clinic@example.com', connection: 'manual', last_error: null },
];
const show = (onChanged = vi.fn()) => renderPage(<ChannelsCard onChanged={onChanged} />);

/** 027 T080 (MVP v1.22 §25 P3): the clinic's channel card and *Connect WhatsApp*. */
describe('<ChannelsCard>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(sdk.listenForSignup).mockImplementation(() => () => undefined);
  });

  it('shows each channel\'s status, sender and last error, never a credential', async () => {
    vi.mocked(communicationApi.getChannels).mockResolvedValue({ items: items({ status: 'error', last_error: 'Token expired' }), embedded_signup: null });
    show();
    expect(await screen.findByTestId('clinic-channel-whatsapp')).toHaveTextContent('Needs attention');
    expect(screen.getByTestId('clinic-channel-whatsapp')).toHaveTextContent('Token expired');
    expect(screen.getByTestId('clinic-channel-email')).toHaveTextContent('clinic@example.com');
    expect(screen.getByTestId('clinic-channel-sms')).toHaveTextContent('Shared sender');
  });

  it('tells the clinic to ask support when Embedded Signup is not configured', async () => {
    vi.mocked(communicationApi.getChannels).mockResolvedValue({ items: items(), embedded_signup: null });
    show();
    expect(await screen.findByText('To connect your own WhatsApp number, contact support.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect WhatsApp' })).not.toBeInTheDocument();
  });

  it('hides the button once WhatsApp is connected', async () => {
    vi.mocked(communicationApi.getChannels).mockResolvedValue({ items: items({ status: 'connected', sender: '+966 50 123 4567' }), embedded_signup: CONFIG });
    show();
    await screen.findByTestId('clinic-channel-whatsapp');
    expect(screen.queryByRole('button', { name: 'Connect WhatsApp' })).not.toBeInTheDocument();
  });

  it('connects: loads the SDK on press, hands the code and Meta\'s ids to the server, refreshes', async () => {
    vi.mocked(communicationApi.getChannels).mockResolvedValue({ items: items(), embedded_signup: CONFIG });
    vi.mocked(sdk.loadFacebookSdk).mockResolvedValue({} as never);
    let finish: (s: sdk.SignupSession) => void = () => undefined;
    vi.mocked(sdk.listenForSignup).mockImplementation((onFinish) => {
      finish = onFinish;
      return () => undefined;
    });
    // Meta posts its message while the dialog is open, then the login callback hands over the code.
    vi.mocked(sdk.requestSignupCode).mockImplementation(async () => {
      finish({ phone_number_id: 'pn-1', waba_id: 'waba-1' });
      return 'one-time-code';
    });
    vi.mocked(communicationApi.connectWhatsApp).mockResolvedValue({ channel: 'whatsapp', status: 'connected', sender: '+966', connection: 'embedded_signup', last_error: null });
    const onChanged = vi.fn();
    show(onChanged);
    expect(sdk.loadFacebookSdk).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole('button', { name: 'Connect WhatsApp' }));
    await waitFor(() => expect(communicationApi.connectWhatsApp).toHaveBeenCalledWith({ code: 'one-time-code', phone_number_id: 'pn-1', waba_id: 'waba-1' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(communicationApi.getChannels).toHaveBeenCalledTimes(2);
  });

  it('does nothing when the customer closes Meta\'s dialog, and shows a failure plainly', async () => {
    vi.mocked(communicationApi.getChannels).mockResolvedValue({ items: items(), embedded_signup: CONFIG });
    vi.mocked(sdk.loadFacebookSdk).mockResolvedValue({} as never);
    vi.mocked(sdk.requestSignupCode).mockResolvedValue(null);
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Connect WhatsApp' }));
    await waitFor(() => expect(sdk.requestSignupCode).toHaveBeenCalled());
    expect(communicationApi.connectWhatsApp).not.toHaveBeenCalled();

    vi.mocked(sdk.loadFacebookSdk).mockRejectedValue(new Error('sdk_blocked'));
    await userEvent.click(screen.getByRole('button', { name: 'Connect WhatsApp' }));
    expect(await screen.findByText('Could not connect WhatsApp. Try again or contact support.')).toBeInTheDocument();
  });

  it('works in Arabic', async () => {
    await switchLanguage('ar');
    vi.mocked(communicationApi.getChannels).mockResolvedValue({ items: items(), embedded_signup: CONFIG });
    show();
    expect(await screen.findByRole('button', { name: 'ربط واتساب' })).toBeInTheDocument();
  });
});
