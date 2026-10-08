import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import { CampaignDialog } from '../../../components/campaigns/CampaignDialog';
import { defaultCampaignName, startIso, suggestedStart, marketingTemplatesFor, OWN_TEXT, defaultChoice } from '../../../components/campaigns/campaignForm';
import * as campaignsApi from '../../../api/campaigns';
import * as templatesApi from '../../../api/message-templates';
import * as communicationApi from '../../../api/communication';
import { renderPage } from '../../render';
import { switchLanguage, t } from '../../setup';
import { makeApiError } from '../../mocks/api';
import { localToday } from '../../../utils/date';
import { MARKETING_TEMPLATES, campaign, fakePlan, marketer, owner } from './fixtures';

vi.mock('../../../api/campaigns', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/campaigns')>();
  return { ...actual, preview: vi.fn(), create: vi.fn() };
});
vi.mock('../../../api/message-templates');
vi.mock('../../../api/communication');

const SEGMENT = { id: 'seg-1', name: 'Recall due' };

const renderDialog = (user: typeof marketer = marketer) => {
  const onClose = vi.fn();
  renderPage(<CampaignDialog open segment={SEGMENT} onClose={onClose} />, {
    route: '/marketing/segments/seg-1',
    path: '/marketing/segments/seg-1',
    user,
    extraRoutes: <Route path="/marketing/campaigns/:id" element={<p>campaign page</p>} />,
  });
  return { onClose };
};

const part = (language: 'Arabic' | 'English') => within(screen.getByRole('region', { name: new RegExp(`^${language} message`) }));
const sendButton = () => screen.getByTestId('campaign-send');
const lastPreview = () => vi.mocked(campaignsApi.preview).mock.calls.at(-1)?.[1];

/** Types each language's offer (the default templates leave a place for it). */
const typeOffers = async () => {
  await userEvent.type(part('Arabic').getByLabelText(/Your offer/), 'خصم 20%');
  await userEvent.type(part('English').getByLabelText(/Your offer/), '20% off');
};

/** 024 US4 T031 (contracts/ui.md *CampaignDialog*; MVP v1.19 §14 rules 12–14, FR-010–FR-013). */
describe('<CampaignDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(templatesApi.list).mockReset().mockResolvedValue(MARKETING_TEMPLATES);
    vi.mocked(communicationApi.getSettings).mockReset();
    vi.mocked(campaignsApi.preview).mockReset().mockImplementation(fakePlan());
    vi.mocked(campaignsApi.create).mockReset().mockResolvedValue(campaign({ id: 'c9', name: 'Recall due — October', status: 'scheduled' }));
  });

  it('pre-fills the name, WhatsApp and the default marketing template of each language, then counts the audience', async () => {
    renderDialog();
    expect(await screen.findByRole('dialog', { name: 'Send a campaign — Recall due' })).toBeInTheDocument();
    expect(templatesApi.list).toHaveBeenCalledWith({ type: 'marketing', active: 'true' });
    // Without Message Templates Write the channel set-up is not read (the dry run tells).
    expect(communicationApi.getSettings).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Campaign name/)).toHaveValue(`Recall due — ${localToday()}`);
    await waitFor(() => expect(screen.getByRole('radio', { name: 'WhatsApp' })).toHaveAttribute('aria-checked', 'true'));
    expect(part('Arabic').getByLabelText('Template')).toHaveValue('mk-wa-ar');
    expect(part('English').getByLabelText('Template')).toHaveValue('mk-wa-en');
    // The default first, then the others; own text and "not in this language" last.
    expect(within(part('English').getByLabelText('Template')).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Marketing message — WhatsApp', 'Autumn offer — WhatsApp', 'Own text', 'Do not send in English',
    ]);

    // The dry run of the defaults, at once: the audience, why the others are excluded, the samples.
    await waitFor(() => expect(lastPreview()).toEqual({ channel: 'whatsapp', content: { ar: { template_id: 'mk-wa-ar' }, en: { template_id: 'mk-wa-en' } } }));
    expect(campaignsApi.preview).toHaveBeenCalledWith('seg-1', expect.anything());
    expect(await screen.findByTestId('campaign-audience')).toHaveTextContent('342 of 1120 patients will receive it');
    const excluded = within(screen.getByRole('group', { name: 'Not sent to' }));
    expect(excluded.getByText('Did not agree to marketing: 700')).toBeInTheDocument();
    expect(excluded.getByText('Opted out of this channel: 78')).toBeInTheDocument();
    expect(screen.getByTestId('campaign-sample-en')).toHaveTextContent('Reply STOP to stop our offers.');
    expect(screen.getByTestId('campaign-sample-ar')).toHaveAttribute('dir', 'rtl');
    expect(part('English').getByText('As Sara Ali will read it')).toBeInTheDocument();
    expect(part('English').getByText('Empty for this patient: {{custom_message}}')).toBeInTheDocument();
    // The offer is not typed yet: the button names the count but cannot send.
    expect(sendButton()).toHaveTextContent('Send to 342 patients');
    expect(sendButton()).toBeDisabled();

    await typeOffers();
    await waitFor(() =>
      expect(lastPreview()).toEqual({
        channel: 'whatsapp',
        content: { ar: { template_id: 'mk-wa-ar', custom_message: 'خصم 20%' }, en: { template_id: 'mk-wa-en', custom_message: '20% off' } },
      })
    );
    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(part('English').getByRole('heading')).toHaveTextContent('English message');
    expect(screen.getByTestId('campaign-sample-en')).toHaveTextContent('20% off');
  });

  it('disables a channel the server has not set up and starts on the first one that is (Message Templates Write)', async () => {
    vi.mocked(communicationApi.getSettings).mockResolvedValue({ channels: { whatsapp: 'none', sms: 'log', email: 'smtp' } } as communicationApi.CommunicationSettings);
    renderDialog(owner);
    const whatsapp = await screen.findByRole('radio', { name: 'WhatsApp (Not set up)' });
    expect(whatsapp).toBeDisabled();
    await waitFor(() => expect(screen.getByRole('radio', { name: 'SMS' })).toHaveAttribute('aria-checked', 'true'));
    expect(part('Arabic').getByLabelText('Template')).toHaveValue('mk-sms-ar');
    await waitFor(() => expect(lastPreview()?.channel).toBe('sms'));
  });

  it('marks a channel Not set up when the dry run says so (409) and moves to the next one', async () => {
    vi.mocked(campaignsApi.preview).mockImplementation(async (id, input) => {
      if (input.channel === 'whatsapp') throw makeApiError(409, 'This channel is not set up on the server');
      return fakePlan()(id, input);
    });
    renderDialog();
    expect(await screen.findByRole('radio', { name: 'WhatsApp (Not set up)' })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole('radio', { name: 'SMS' })).toHaveAttribute('aria-checked', 'true'));
    expect(part('English').getByLabelText('Template')).toHaveValue('mk-sms-en');
    expect(await screen.findByTestId('campaign-audience')).toHaveTextContent('342 of 1120');
  });

  it('shows who is excluded and why when nobody can receive it, and cannot send (§21 #3, US4 scenario 7)', async () => {
    vi.mocked(campaignsApi.preview).mockRejectedValue(
      makeApiError(422, 'No patient of this segment can receive marketing messages on this channel', {}, { audience: { matched: 5, eligible: 0, excluded: { no_marketing_consent: 5 } } })
    );
    renderDialog();
    expect(await screen.findByText('No patient of this segment can receive marketing messages on this channel')).toBeInTheDocument();
    expect(screen.getByTestId('campaign-audience')).toHaveTextContent('0 of 5 patients will receive it');
    expect(screen.getByText('Did not agree to marketing: 5')).toBeInTheDocument();
    await typeOffers();
    expect(sendButton()).toHaveTextContent('Send to 0 patients');
    expect(sendButton()).toBeDisabled();
  });

  it('shows the server refusing a placeholder on the field, and warns about own text on WhatsApp', async () => {
    vi.mocked(campaignsApi.preview).mockImplementation(async (id, input) => {
      if (input.content.en?.body?.includes('{{invoice_amount}}')) {
        throw makeApiError(422, '{{invoice_amount}} cannot be used in a campaign', { 'content.en.body': '{{invoice_amount}} cannot be used in a campaign' });
      }
      return fakePlan()(id, input);
    });
    renderDialog();
    await waitFor(() => expect(part('English').getByLabelText('Template')).toHaveValue('mk-wa-en'));
    await userEvent.selectOptions(part('English').getByLabelText('Template'), OWN_TEXT);
    expect(screen.getByText(/WhatsApp delivers marketing outside a conversation only with an approved template/)).toBeInTheDocument();
    await userEvent.type(part('English').getByLabelText(/^Message/), 'You owe {{{{invoice_amount}}');
    expect(await part('English').findByText('{{invoice_amount}} cannot be used in a campaign')).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();
  });

  it('sends in one language only when the other is not wanted', async () => {
    renderDialog();
    await waitFor(() => expect(part('Arabic').getByLabelText('Template')).toHaveValue('mk-wa-ar'));
    await userEvent.selectOptions(part('Arabic').getByLabelText('Template'), 'Do not send in Arabic');
    await userEvent.type(part('English').getByLabelText(/Your offer/), '20% off');
    await waitFor(() => expect(lastPreview()).toEqual({ channel: 'whatsapp', content: { en: { template_id: 'mk-wa-en', custom_message: '20% off' } } }));
    await waitFor(() => expect(sendButton()).toBeEnabled());
  });

  it('schedules for later: the button says so and the dry run carries the start', async () => {
    renderDialog();
    await screen.findByTestId('campaign-audience');
    await typeOffers();
    await userEvent.click(screen.getByRole('radio', { name: 'Later' }));
    expect(screen.getByLabelText(/Start at/)).toHaveValue(suggestedStart());
    await waitFor(() => expect(lastPreview()?.start_at).toBe(new Date(suggestedStart()).toISOString()));
    await waitFor(() => expect(sendButton()).toHaveTextContent('Schedule for 342 patients'));
    expect(sendButton()).toBeEnabled();
  });

  it('creates the campaign — Send campaign → Send to N (2 clicks + typing) — and opens its page', async () => {
    const { onClose } = renderDialog();
    await screen.findByTestId('campaign-audience');
    await typeOffers();
    await waitFor(() => expect(sendButton()).toBeEnabled());
    await userEvent.click(sendButton());
    await waitFor(() =>
      expect(campaignsApi.create).toHaveBeenCalledWith('seg-1', {
        name: `Recall due — ${localToday()}`,
        channel: 'whatsapp',
        content: { ar: { template_id: 'mk-wa-ar', custom_message: 'خصم 20%' }, en: { template_id: 'mk-wa-en', custom_message: '20% off' } },
      })
    );
    expect(onClose).toHaveBeenCalled();
    expect(await screen.findByText('campaign page')).toBeInTheDocument();
    expect(await screen.findByText('Campaign “Recall due — October” is on its way')).toBeInTheDocument();
  });

  it('keeps the dialog open with the reason when the creation is refused', async () => {
    vi.mocked(campaignsApi.create).mockRejectedValue(makeApiError(409, 'This channel is not set up on the server'));
    renderDialog();
    await screen.findByTestId('campaign-audience');
    await typeOffers();
    await waitFor(() => expect(sendButton()).toBeEnabled());
    await userEvent.click(sendButton());
    expect(await within(screen.getByRole('dialog')).findAllByText('This channel is not set up on the server')).not.toHaveLength(0);
    expect(screen.queryByText('campaign page')).toBeNull();
  });

  it('is written in Arabic', async () => {
    await switchLanguage('ar');
    renderDialog();
    expect(await screen.findByRole('dialog', { name: 'إرسال حملة — Recall due' })).toBeInTheDocument();
    expect(await screen.findByTestId('campaign-audience')).toHaveTextContent(t('campaigns.audience', { count: 342, total: 1120 }));
    expect(screen.getByRole('region', { name: /^الرسالة باللغة العربية/ })).toBeInTheDocument();
    expect(sendButton()).toHaveTextContent(t('campaigns.send_to', { count: 342 }));
  });
});

describe('campaign form rules', () => {
  it('names a campaign after its segment and the date, within 120 characters', () => {
    expect(defaultCampaignName('Recall due', '2026-10-08')).toBe('Recall due — 2026-10-08');
    expect(defaultCampaignName('x'.repeat(200), '2026-10-08')).toHaveLength(120);
  });

  it('offers the channel and language\'s active marketing templates, the default first', () => {
    expect(marketingTemplatesFor(MARKETING_TEMPLATES, 'whatsapp', 'en').map((tpl) => tpl.id)).toEqual(['mk-wa-en', 'mk-wa-en-2']);
    expect(defaultChoice(MARKETING_TEMPLATES, 'email', 'ar')).toBe(OWN_TEXT);
  });

  it('accepts a start after now and at most 30 days ahead', () => {
    const now = new Date(2026, 9, 8, 12, 0);
    expect(startIso('2026-10-08T11:00', now)).toBeNull();
    expect(startIso('2026-10-09T10:00', now)).toBe(new Date(2026, 9, 9, 10, 0).toISOString());
    expect(startIso('2026-11-08T12:01', now)).toBeNull();
    expect(startIso('', now)).toBeNull();
  });
});
