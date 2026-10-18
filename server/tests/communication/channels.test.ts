import { env } from '../../src/config/env';
import * as mailer from '../../src/shared/mailer';
import {
  CHANNEL_TIMEOUT_MS, CHANNEL_UNAVAILABLE, PermanentChannelError, TemporaryChannelError, channelModes, driverFor, failNext,
  isChannelAvailable, resetChannels, sentMessages, type OutgoingMessage,
} from '../../src/shared/channels';
import { metaWhatsAppDriver, whatsAppPayload } from '../../src/shared/channels/meta-whatsapp';
import { httpSmsDriver } from '../../src/shared/channels/http-sms';
import { smtpEmailDriver } from '../../src/shared/channels/smtp-email';
import { logDriver } from '../../src/shared/channels/log';
import { captureLogs } from '../setup/log-capture';

const META = { apiUrl: 'https://graph.example.test/v21.0/', token: 'meta-token', phoneNumberId: '1234567890' };
const SMS = { apiUrl: 'https://sms.example.test/send', apiKey: 'sms-key', sender: 'CLINIC' };

const message = (over: Partial<OutgoingMessage> = {}): OutgoingMessage => ({
  id: '0b0e8d1c-6a3f-4d6e-9b8e-3f1c2a4b5c6d',
  channel: 'whatsapp',
  recipient: '+966500000001',
  body: 'Dear Sara, your appointment is on Thursday, 8 October 2026 at 10:30 AM.',
  language: 'en',
  ...over,
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type FetchArgs = [string, RequestInit];
const mockFetch = (impl: (...args: FetchArgs) => Promise<Response>) => jest.spyOn(global, 'fetch').mockImplementation(impl as unknown as typeof fetch);
const sentBody = (spy: jest.SpyInstance) => JSON.parse(String((spy.mock.calls[0][1] as RequestInit).body));
const sentHeaders = (spy: jest.SpyInstance) => (spy.mock.calls[0][1] as RequestInit).headers as Record<string, string>;

/** 023 research R3 (MVP v1.18 §13 rules 18 and 21): channel drivers over `fetch`, error classes, the test driver. */
describe('channel drivers', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    resetChannels();
    mailer.resetOutbox();
  });

  describe('WhatsApp (Meta Cloud API)', () => {
    it('posts a text message to {api}/{phone number id}/messages with the bearer token and keeps the wamid', async () => {
      const spy = mockFetch(async () => json({ messaging_product: 'whatsapp', messages: [{ id: 'wamid.HBgM' }] }));
      const result = await metaWhatsAppDriver(META).send(message());
      expect(result).toEqual({ provider_message_id: 'wamid.HBgM' });
      expect(spy.mock.calls[0][0]).toBe('https://graph.example.test/v21.0/1234567890/messages');
      expect((spy.mock.calls[0][1] as RequestInit).method).toBe('POST');
      expect(sentHeaders(spy)).toMatchObject({ Authorization: 'Bearer meta-token', 'Content-Type': 'application/json' });
      expect(sentBody(spy)).toEqual({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: '966500000001',
        type: 'text',
        text: { preview_url: false, body: message().body },
      });
    });

    it('sends an approved template with its body parameters in order and the template language (rule 21)', async () => {
      const spy = mockFetch(async () => json({ messages: [{ id: 'wamid.T' }] }));
      await metaWhatsAppDriver(META).send(
        message({ language: 'ar', whatsapp_template: { name: 'appointment_reminder_ar', parameters: ['سارة', 'الخميس، 8 أكتوبر 2026', '10:30 ص'] } })
      );
      expect(sentBody(spy)).toEqual({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: '966500000001',
        type: 'template',
        template: {
          name: 'appointment_reminder_ar',
          language: { code: 'ar' },
          components: [{ type: 'body', parameters: [{ type: 'text', text: 'سارة' }, { type: 'text', text: 'الخميس، 8 أكتوبر 2026' }, { type: 'text', text: '10:30 ص' }] }],
        },
      });
    });

    it('sends a template without placeholders with no components', () => {
      const payload = whatsAppPayload(message({ whatsapp_template: { name: 'hello_world', parameters: [] } }));
      expect(payload.template).toEqual({ name: 'hello_world', language: { code: 'en' }, components: [] });
    });

    it.each([
      ['HTTP 429', 429, { error: { code: 4, message: 'Application request limit reached' } }],
      ['HTTP 500', 500, { error: { code: 1, message: 'An unknown error occurred' } }],
      ['HTTP 503 without a body', 503, null],
      ['Meta 130429 (throughput) with HTTP 400', 400, { error: { code: 130429, message: 'Rate limit hit' } }],
      ['Meta 131056 (pair rate limit) with HTTP 400', 400, { error: { code: 131056, message: 'Pair rate limit hit' } }],
    ])('treats %s as temporary', async (_name, status, body) => {
      mockFetch(async () => (body === null ? new Response('', { status }) : json(body, status)));
      await expect(metaWhatsAppDriver(META).send(message())).rejects.toBeInstanceOf(TemporaryChannelError);
    });

    it.each([
      ['Meta 131026 (undeliverable)', 400, { error: { code: 131026, message: 'Message undeliverable', error_data: { details: 'Receiver is incapable of receiving this message' } } }],
      ['HTTP 400', 400, { error: { code: 100, message: 'Invalid parameter' } }],
      ['HTTP 401', 401, { error: { code: 190, message: 'Invalid OAuth access token' } }],
    ])('treats %s as permanent and keeps the provider text', async (_name, status, body) => {
      mockFetch(async () => json(body, status));
      const error = await metaWhatsAppDriver(META).send(message()).catch((e) => e);
      expect(error).toBeInstanceOf(PermanentChannelError);
      expect(error.code).toBe(body.error.code);
      expect(error.message).toContain(body.error.message);
    });

    it('keeps the provider details of a refusal', async () => {
      mockFetch(async () => json({ error: { code: 131026, message: 'Message undeliverable', error_data: { details: 'Receiver is incapable' } } }, 400));
      await expect(metaWhatsAppDriver(META).send(message())).rejects.toThrow('WhatsApp 131026: Message undeliverable: Receiver is incapable');
    });

    it('treats a network error as temporary', async () => {
      mockFetch(async () => {
        throw new TypeError('fetch failed');
      });
      const error = await metaWhatsAppDriver(META).send(message()).catch((e) => e);
      expect(error).toBeInstanceOf(TemporaryChannelError);
      expect(error.code).toBe('network');
    });

    it('gives up after 10 seconds without an answer — temporary', async () => {
      jest.useFakeTimers();
      let signal: AbortSignal | undefined;
      mockFetch(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            signal = init.signal ?? undefined;
            signal?.addEventListener('abort', () => reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })));
          })
      );
      const pending = metaWhatsAppDriver(META).send(message());
      const outcome = pending.catch((e) => e);
      await jest.advanceTimersByTimeAsync(CHANNEL_TIMEOUT_MS - 1);
      expect(signal?.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      const error = await outcome;
      expect(CHANNEL_TIMEOUT_MS).toBe(10_000);
      expect(signal?.aborted).toBe(true);
      expect(error).toBeInstanceOf(TemporaryChannelError);
      expect(error.code).toBe('timeout');
    });
  });

  describe('SMS (HTTP gateway)', () => {
    it('posts { to, message, sender, reference } with the bearer key and keeps the gateway id', async () => {
      const spy = mockFetch(async () => json({ id: 98765, status: 'accepted' }));
      const sms = message({ channel: 'sms', body: 'Reminder: 10:30 AM tomorrow' });
      expect(await httpSmsDriver(SMS).send(sms)).toEqual({ provider_message_id: '98765' });
      expect(spy.mock.calls[0][0]).toBe('https://sms.example.test/send');
      expect(sentHeaders(spy)).toMatchObject({ Authorization: 'Bearer sms-key', 'Content-Type': 'application/json' });
      expect(sentBody(spy)).toEqual({ to: '+966500000001', message: 'Reminder: 10:30 AM tomorrow', sender: 'CLINIC', reference: sms.id });
    });

    it('classifies 429 / 5xx as temporary and other 4xx as permanent', async () => {
      mockFetch(async () => json({ error: 'busy' }, 503));
      await expect(httpSmsDriver(SMS).send(message({ channel: 'sms' }))).rejects.toBeInstanceOf(TemporaryChannelError);
      jest.restoreAllMocks();
      mockFetch(async () => json({ error: 'slow down' }, 429));
      await expect(httpSmsDriver(SMS).send(message({ channel: 'sms' }))).rejects.toBeInstanceOf(TemporaryChannelError);
      jest.restoreAllMocks();
      mockFetch(async () => json({ error: 'invalid number' }, 422));
      await expect(httpSmsDriver(SMS).send(message({ channel: 'sms' }))).rejects.toThrow(new PermanentChannelError('SMS 422: invalid number'));
    });
  });

  describe('E-mail (SMTP through the mailer)', () => {
    it('sends the rendered subject and text to the recipient', async () => {
      const email = message({ channel: 'email', recipient: 'sara@example.com', subject: 'Your invoice', body: 'Amount due: 350.00 SAR' });
      await smtpEmailDriver().send(email);
      expect(mailer.outbox).toEqual([{ to: 'sara@example.com', subject: 'Your invoice', text: 'Amount due: 350.00 SAR', kind: 'patient_message' }]);
    });

    it('keeps the SMTP Message-ID', async () => {
      jest.spyOn(mailer, 'sendMail').mockResolvedValue('<abc@clinic.local>');
      expect(await smtpEmailDriver().send(message({ channel: 'email', recipient: 'a@b.c' }))).toEqual({ provider_message_id: '<abc@clinic.local>' });
    });

    it('treats an SMTP 5xx reply or a refused envelope as permanent, a connection problem or 4xx as temporary', async () => {
      const send = jest.spyOn(mailer, 'sendMail');
      const email = message({ channel: 'email', recipient: 'nobody@example.com' });
      send.mockRejectedValueOnce(Object.assign(new Error('Mailbox unavailable'), { responseCode: 550 }));
      await expect(smtpEmailDriver().send(email)).rejects.toBeInstanceOf(PermanentChannelError);
      send.mockRejectedValueOnce(Object.assign(new Error('No recipients defined'), { code: 'EENVELOPE' }));
      await expect(smtpEmailDriver().send(email)).rejects.toBeInstanceOf(PermanentChannelError);
      send.mockRejectedValueOnce(Object.assign(new Error('Greylisted'), { responseCode: 451 }));
      await expect(smtpEmailDriver().send(email)).rejects.toBeInstanceOf(TemporaryChannelError);
      send.mockRejectedValueOnce(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNECTION' }));
      await expect(smtpEmailDriver().send(email)).rejects.toBeInstanceOf(TemporaryChannelError);
    });
  });

  describe('log driver', () => {
    // 029 (FR-015): the line carries the message id, the channel and the text's length — never the recipient or the text.
    it('accepts the message and logs only its id, channel and length', async () => {
      const capture = captureLogs();
      try {
        const long = message({ body: 'x'.repeat(100) });
        expect(await logDriver('whatsapp').send(long)).toEqual({ provider_message_id: `log-${long.id}` });
        expect(capture.events('outbound.call')).toEqual([
          expect.objectContaining({ target: 'whatsapp', operation: 'send', outcome: 'ok', message_id: long.id, channel: 'whatsapp', length: 100 }),
        ]);
        expect(capture.text()).not.toContain('500000001');
        expect(capture.text()).not.toContain('xxxxxxxxxx');
      } finally {
        capture.restore();
      }
    });
  });

  describe('memory driver and driverFor', () => {
    const saved = { WHATSAPP_PROVIDER: env.WHATSAPP_PROVIDER, SMS_PROVIDER: env.SMS_PROVIDER, EMAIL_PROVIDER: env.EMAIL_PROVIDER };
    const setEnv = (values: Partial<typeof saved>) => Object.assign(env as unknown as Record<string, string>, values);
    afterEach(() => setEnv(saved));

    it('uses the memory driver for every channel that is set up, under test, whatever the configured provider', async () => {
      setEnv({ WHATSAPP_PROVIDER: 'meta', SMS_PROVIDER: 'http', EMAIL_PROVIDER: 'log' });
      for (const channel of ['whatsapp', 'sms', 'email'] as const) expect(driverFor(channel).mode).toBe('memory');
      const spy = jest.spyOn(global, 'fetch');
      const sent = message();
      expect(await driverFor('whatsapp').send(sent)).toEqual({ provider_message_id: `mem-${sent.id}` });
      expect(sentMessages).toEqual([sent]);
      expect(spy).not.toHaveBeenCalled();
    });

    it('scripts failures per channel with failNext, then sends normally', async () => {
      failNext('sms', 'temporary', 'gateway busy');
      failNext('sms', 'permanent');
      const sms = driverFor('sms');
      const first = await sms.send(message({ channel: 'sms' })).catch((e) => e);
      expect(first).toBeInstanceOf(TemporaryChannelError);
      expect(first.message).toBe('gateway busy');
      await expect(sms.send(message({ channel: 'sms' }))).rejects.toBeInstanceOf(PermanentChannelError);
      await sms.send(message({ channel: 'sms' }));
      await driverFor('whatsapp').send(message());
      expect(sentMessages.map((m) => m.channel)).toEqual(['sms', 'whatsapp']);
      resetChannels();
      expect(sentMessages).toEqual([]);
    });

    it('refuses every message on a channel that is not set up (none) — permanently', async () => {
      setEnv({ SMS_PROVIDER: 'none' });
      expect(channelModes()).toEqual({ whatsapp: saved.WHATSAPP_PROVIDER, sms: 'none', email: saved.EMAIL_PROVIDER });
      expect(isChannelAvailable('sms')).toBe(false);
      expect(isChannelAvailable('whatsapp')).toBe(saved.WHATSAPP_PROVIDER !== 'none');
      const driver = driverFor('sms');
      expect(driver.mode).toBe('none');
      const error = await driver.send(message({ channel: 'sms' })).catch((e) => e);
      expect(error).toBeInstanceOf(PermanentChannelError);
      expect(error.message).toBe(CHANNEL_UNAVAILABLE);
      expect(sentMessages).toEqual([]);
    });
  });
});
