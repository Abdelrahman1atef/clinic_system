import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import fallback from '../src/data/snapshot.fallback.json';
import { copyFor } from '../src/i18n';
import { RequestForm } from '../src/islands/RequestForm';
import { DemoForm } from '../src/islands/DemoForm';
import type { Snapshot } from '../src/data/site';

vi.mock('@clinic/ui/pow', () => ({ solveChallenge: vi.fn(async () => ({ id: 'c1', number: 3 })) }));

/** 031 (US2; LANDING §5 S6, S9; contracts/public-api.md): the request and demo forms. */
const snapshot = fallback as unknown as Snapshot;
const fetchMock = vi.fn();

const answer = (status: number, body: object) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

describe('public forms', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState(null, '', '/en/specialties/request/?s=dermatology');
  });
  afterEach(() => vi.unstubAllGlobals());

  const fillRequest = async () => {
    await userEvent.type(screen.getByLabelText(/Full name/), 'Dr Sara');
    await userEvent.type(screen.getByLabelText(/Mobile/), '0501234567');
    await userEvent.click(screen.getByLabelText('You may contact me about this request.'));
  };

  it('pre-selects the specialty from the address and checks the fields before sending', async () => {
    render(<RequestForm lang="en" copy={copyFor('en')} snapshot={snapshot} apiBase="http://api.test" />);
    expect(screen.getByLabelText(/Specialty/)).toHaveValue('dermatology');
    await userEvent.click(screen.getByRole('button', { name: 'Send my request' }));
    expect(screen.getByText('Please give a mobile number or an e-mail.')).toBeInTheDocument();
    expect(screen.getByText('Please allow us to contact you about this request.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the request with the consents, the language and the solved puzzle, then thanks', async () => {
    fetchMock.mockImplementation((url: string) =>
      url.endsWith('/challenge') ? answer(200, { data: { id: 'c1' } }) : answer(200, { status: 'success', data: { status: 'received' } })
    );
    render(<RequestForm lang="en" copy={copyFor('en')} snapshot={snapshot} apiBase="http://api.test" />);
    await fillRequest();
    await userEvent.click(screen.getByRole('button', { name: 'Send my request' }));
    expect(await screen.findByRole('heading', { name: "Thanks — you're on the list." })).toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/specialty-requests'))!;
    expect(url).toBe('http://api.test/api/public/specialty-requests');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ specialty: 'dermatology', name: 'Dr Sara', phone: '0501234567', email: null, country: 'SA', language: 'en', consents: { contact: true, marketing: false, progress: false }, pow: { id: 'c1', number: 3 } });
  });

  it('says so when the visitor is already on the list', async () => {
    fetchMock.mockImplementation((url: string) => (url.endsWith('/challenge') ? answer(200, { data: {} }) : answer(200, { data: { status: 'already_listed' } })));
    render(<RequestForm lang="en" copy={copyFor('en')} snapshot={snapshot} apiBase="http://api.test" />);
    await fillRequest();
    await userEvent.click(screen.getByRole('button', { name: 'Send my request' }));
    expect(await screen.findByText('You are already on the list for this specialty.')).toBeInTheDocument();
  });

  it('keeps the answers and explains a refused (429) or dropped (offline) send', async () => {
    fetchMock.mockImplementation((url: string) => (url.endsWith('/challenge') ? answer(200, { data: {} }) : answer(429, { status: 'error' })));
    render(<RequestForm lang="en" copy={copyFor('en')} snapshot={snapshot} apiBase="http://api.test" />);
    await fillRequest();
    await userEvent.click(screen.getByRole('button', { name: 'Send my request' }));
    expect(await screen.findByText('Too many attempts — please try again in a few minutes.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Full name/)).toHaveValue('Dr Sara');
    fetchMock.mockImplementation((url: string) => (url.endsWith('/challenge') ? answer(200, { data: {} }) : Promise.reject(new TypeError('offline'))));
    await userEvent.click(screen.getByRole('button', { name: 'Send my request' }));
    expect(await screen.findByText('The connection dropped. Your answers are kept — please try again.')).toBeInTheDocument();
  });

  it('shows the server field errors without the submitted values', async () => {
    fetchMock.mockImplementation((url: string) =>
      url.endsWith('/challenge') ? answer(200, { data: {} }) : answer(400, { status: 'error', error: [{ field: 'email', message: 'Invalid e-mail' }] })
    );
    render(<RequestForm lang="en" copy={copyFor('en')} snapshot={snapshot} apiBase="http://api.test" />);
    await fillRequest();
    await userEvent.click(screen.getByRole('button', { name: 'Send my request' }));
    expect(await screen.findByText('Invalid e-mail')).toBeInTheDocument();
  });

  it('books a demo request', async () => {
    window.history.replaceState(null, '', '/en/demo/');
    fetchMock.mockImplementation((url: string) => (url.endsWith('/challenge') ? answer(200, { data: {} }) : answer(200, { data: { status: 'received' } })));
    render(<DemoForm lang="en" copy={copyFor('en')} snapshot={snapshot} apiBase="http://api.test" />);
    await userEvent.type(screen.getByLabelText(/Full name/), 'Dr Omar');
    await userEvent.type(screen.getByLabelText(/Clinic or organisation name/), 'Smile Clinic');
    await userEvent.type(screen.getByLabelText(/City/), 'Jeddah');
    await userEvent.type(screen.getByLabelText(/Mobile/), '0551234567');
    await userEvent.click(screen.getByLabelText('You may contact me about this request.'));
    await userEvent.click(screen.getByRole('button', { name: 'Request a demo' }));
    expect(await screen.findByText('Thanks — we will contact you to arrange the demo.')).toBeInTheDocument();
    const body = JSON.parse(fetchMock.mock.calls.find(([u]) => String(u).endsWith('/demo-requests'))![1].body);
    expect(body).toMatchObject({ name: 'Dr Omar', clinic_name: 'Smile Clinic', city: 'Jeddah', channel: 'whatsapp', preferred_time: 'any', specialty: 'dentistry' });
  });
});
