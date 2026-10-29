import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Message } from '../../../api/messages';
import { prescriptionsApi, type SendPreview } from '../../../api/prescriptions';
import { SendDialog } from '../../../components/prescriptions/SendDialog';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/prescriptions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/prescriptions')>();
  return { ...actual, prescriptionsApi: { ...actual.prescriptionsApi, sendPreview: vi.fn(), send: vi.fn() } };
});

const open = { recipient: '+966500000009', recipient_valid: true, consent: true, available: true };
const BODY = 'Prescription RX-2026-00001 from Smile Clinic: Amoxicillin 500 mg — 1 capsule three times a day for 5 days ؛ Ibuprofen 400 mg — 1 tablet when needed. Code ABCD2345. Dr. Dina Doctor';

const preview = (over: Partial<SendPreview> = {}): SendPreview => ({
  channel: 'sms', recipient: '+966500000009', recipient_valid: true, consent: { whatsapp: false, sms: true, email: true }, subject: null, body: BODY, unfilled: [],
  length: BODY.length, limit: 1000, language: 'en', template_type: 'prescription', template: { id: 't1', name: 'Prescription', type: 'prescription', language: 'en' },
  patient_active: true, template_missing: false, prescription: { id: 'rx2', number: 'RX-2026-00001' },
  // WhatsApp: the patient opted out; SMS can carry it; no e-mail address.
  channels: { whatsapp: { ...open, consent: false }, sms: open, email: { ...open, recipient: null, recipient_valid: false } },
  ...over,
});

/** 053 phase 1b (MVP v1.51 §28 RX17, SC-006): *Send to patient* — the issued prescription as one text on the clinic's channel. */
describe('<SendDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(prescriptionsApi.sendPreview).mockReset().mockImplementation(async (_id, channel) => preview({ channel }));
    vi.mocked(prescriptionsApi.send).mockReset().mockResolvedValue({ id: 'm1' } as unknown as Message);
  });

  it('opens on the first channel that can carry it, shows the text and sends it — two clicks from the card', async () => {
    const onClose = vi.fn();
    renderPage(<SendDialog open prescription={{ id: 'rx2', number: 'RX-2026-00001' }} onClose={onClose} />);
    // WhatsApp is asked first, then the dialog moves to SMS (the patient opted out of WhatsApp).
    await waitFor(() => expect(prescriptionsApi.sendPreview).toHaveBeenLastCalledWith('rx2', 'sms'));
    expect(prescriptionsApi.sendPreview).toHaveBeenCalledWith('rx2', 'whatsapp');
    expect(await screen.findByTestId('prescription-send-text')).toHaveTextContent('Amoxicillin 500 mg — 1 capsule three times a day for 5 days ؛ Ibuprofen');
    expect(screen.getByText('+966500000009')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('send-prescription'));
    await waitFor(() => expect(prescriptionsApi.send).toHaveBeenCalledWith('rx2', 'sms'));
    expect(await screen.findByText('Prescription RX-2026-00001 sent')).toBeInTheDocument();
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps Send off and says why when the clinic has no prescription template', async () => {
    vi.mocked(prescriptionsApi.sendPreview).mockImplementation(async (_id, channel) => preview({ channel, template_missing: true, template: null }));
    renderPage(<SendDialog open prescription={{ id: 'rx2', number: 'RX-2026-00001' }} onClose={vi.fn()} />);
    expect(await screen.findByText(/No active prescription template/)).toBeInTheDocument();
    expect(screen.queryByTestId('prescription-send-text')).not.toBeInTheDocument();
    expect(screen.getByTestId('send-prescription')).toBeDisabled();
  });

  it('keeps Send off for an inactive patient', async () => {
    vi.mocked(prescriptionsApi.sendPreview).mockImplementation(async (_id, channel) => preview({ channel, patient_active: false }));
    renderPage(<SendDialog open prescription={{ id: 'rx2', number: 'RX-2026-00001' }} onClose={vi.fn()} />);
    expect(await screen.findByText('The patient is inactive or deceased')).toBeInTheDocument();
    expect(screen.getByTestId('send-prescription')).toBeDisabled();
  });
});
