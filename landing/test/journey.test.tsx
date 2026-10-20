import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import fallback from '../src/data/snapshot.fallback.json';
import { copyFor } from '../src/i18n';
import { Journey } from '../src/islands/Journey';
import type { Snapshot } from '../src/data/site';

/**
 * 031 (US1; LANDING §2, §5, §6.2; contracts/landing.md): the "Hi, Doc" journey.
 * 033 (US1–US3, US5–US6; MVP v1.28 G27–G30): lazy stages, the workspace scene, the live registry. jsdom has no
 * matchMedia, so motion counts as reduced and every scene starts at its end state.
 */
const snapshot = fallback as unknown as Snapshot;
const renderJourney = (lang: 'en' | 'ar' = 'en', signup: string | null = 'http://app.test/signup?lang=en') =>
  render(<Journey lang={lang} copy={copyFor(lang)} snapshot={snapshot} apiBase="http://api.test" signupBase={signup} whatsapp="" />);

const browse = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Skip intro' }));
  await userEvent.click(screen.getByRole('button', { name: 'Browse all specialties' }));
};

/** Requests to the API: the live registry read answers `registry` (or fails), site events are accepted. */
const stubApi = (registry: unknown = null) => {
  const fetchMock = vi.fn(async (url: string) => {
    if (String(url).endsWith('/api/public/specialties')) {
      if (!registry) throw new Error('offline');
      return new Response(JSON.stringify({ status: 'success', data: registry }), { status: 200 });
    }
    return new Response(null, { status: 202 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

describe('<Journey>', () => {
  beforeEach(() => {
    sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    stubApi();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('greets first, with a way to skip the intro', () => {
    renderJourney();
    expect(screen.getByText('Hi, Doc.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Skip intro' })).toBeInTheDocument();
  });

  it('skips straight to the two ways of choosing, and a returning visitor starts there', async () => {
    const { unmount } = renderJourney();
    await userEvent.click(screen.getByRole('button', { name: 'Skip intro' }));
    expect(screen.getByRole('heading', { name: 'What do you practise?' })).toBeInTheDocument();
    unmount();
    renderJourney();
    expect(screen.getByRole('button', { name: 'Explore the body' })).toBeInTheDocument();
  });

  it('explores by body: zooms into the head, then the mouth, which lists its specialties with their status', async () => {
    renderJourney();
    await userEvent.click(screen.getByRole('button', { name: 'Explore my specialty' }));
    await userEvent.click(screen.getByRole('button', { name: 'Explore the body' }));
    const regions = await screen.findByRole('list', { name: 'Choose a part of the body' });
    await userEvent.click(within(regions).getByRole('button', { name: 'Head and neck' }));
    expect(screen.getByRole('heading', { name: 'Choose a part of the head' })).toHaveFocus();
    await userEvent.click(within(screen.getByRole('list', { name: 'Choose a part of the body' })).getByRole('button', { name: 'Mouth' }));
    expect(screen.getByRole('heading', { name: 'Teeth, gums or jaw' })).toHaveFocus();
    const periodontics = screen.getByRole('button', { name: /Periodontics/ });
    expect(within(periodontics).getByText('Available')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Orthodontics/ })).toHaveTextContent('Partly covered');
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(screen.getByRole('heading', { name: 'Choose a part of the head' })).toHaveFocus();
  });

  it('assembles the workspace of an available specialty from its included coverage, ending on "This is your clinic"', async () => {
    renderJourney();
    await browse();
    await userEvent.click(await screen.findByRole('button', { name: /Periodontics/ }));
    expect(await screen.findByRole('heading', { name: 'Built for Periodontics.' })).toHaveFocus();
    const periodontics = snapshot.specialties.specialties.find((s) => s.slug === 'periodontics')!;
    const cards = within(screen.getByRole('list', { name: 'Included today' })).getAllByRole('button');
    expect(cards).toHaveLength(periodontics.coverage.filter((c) => c.included).length);
    expect(screen.getByText('This is your clinic.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start free trial' })).toHaveAttribute('href', 'http://app.test/signup?lang=en&s=periodontics');
    expect(window.location.search).toBe('?s=periodontics');
    await userEvent.click(screen.getByRole('button', { name: 'Explore your workflow' }));
    expect(await screen.findByText('Step 1 of 7')).toBeInTheDocument();
  });

  it('opens the tour at a card\'s step', async () => {
    renderJourney();
    await browse();
    await userEvent.click(await screen.findByRole('button', { name: /Periodontics/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Periodontal charting and comparison' }));
    expect(await screen.findByText('Step 5 of 7')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Chart a full mouth with the keyboard' })).toBeInTheDocument();
  });

  it('lists what a partial specialty does not include yet', async () => {
    renderJourney();
    await browse();
    await userEvent.click(await screen.findByRole('button', { name: /Orthodontics/ }));
    expect(await screen.findByRole('heading', { name: 'Included today' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Not included yet' })).toBeInTheDocument();
    expect(screen.getByText('Cephalometric analysis')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: "Tell us what's missing" })).toHaveAttribute('href', '/en/specialties/request/?s=orthodontics');
  });

  it('is honest about a requested specialty and offers the request form, no trial', async () => {
    renderJourney();
    await browse();
    await userEvent.click(await screen.findByRole('button', { name: /Cardiology/ }));
    expect(await screen.findByRole('heading', { name: "We're not there yet." })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Request my specialty' })).toHaveAttribute('href', '/en/specialties/request/?s=cardiology');
    expect(screen.queryByRole('link', { name: 'Start free trial' })).not.toBeInTheDocument();
    expect(screen.queryByText(/doctors have asked/)).not.toBeInTheDocument();
  });

  it('shows how many doctors asked only when the registry publishes a count, and focuses the heading', async () => {
    const live = structuredClone(snapshot.specialties);
    live.specialties.find((s) => s.slug === 'neurology')!.request_count = 20;
    stubApi(live);
    window.history.replaceState(null, '', '/?s=cardiology');
    renderJourney();
    const heading = await screen.findByRole('heading', { name: "We're not there yet." });
    expect(heading).toHaveFocus();
    expect(screen.queryByText(/doctors have asked/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Choose another specialty' }));
    await userEvent.click(await screen.findByRole('button', { name: /Neurology/ }));
    expect(await screen.findByText('20 doctors have asked for Neurology.')).toBeInTheDocument();
  });

  it('opens on the specialty named in the address', async () => {
    window.history.replaceState(null, '', '/?s=orthodontics');
    renderJourney();
    expect(await screen.findByRole('heading', { name: 'Built for Orthodontics.' })).toBeInTheDocument();
  });

  it('offers only Book a demo when sign-up is off', async () => {
    window.history.replaceState(null, '', '/?s=periodontics');
    renderJourney('en', null);
    expect(await screen.findByRole('link', { name: 'Book a demo' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Start free trial' })).not.toBeInTheDocument();
  });

  it('swaps in the live registry: a status changed in the console shows without a rebuild', async () => {
    const live = structuredClone(snapshot.specialties);
    live.specialties.find((s) => s.slug === 'cardiology')!.status = 'planned';
    const fetchMock = stubApi(live);
    renderJourney();
    await userEvent.click(screen.getByRole('button', { name: 'Skip intro' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('http://api.test/api/public/specialties', expect.anything()));
    await userEvent.click(screen.getByRole('button', { name: 'Browse all specialties' }));
    await userEvent.click(await screen.findByRole('button', { name: /Cardiology/ }));
    expect(await screen.findByRole('link', { name: 'Join as a design partner' })).toBeInTheDocument();
  });

  it('keeps the snapshot silently when the API cannot be reached', async () => {
    renderJourney();
    await browse();
    await userEvent.click(await screen.findByRole('button', { name: /Cardiology/ }));
    expect(await screen.findByRole('link', { name: 'Request my specialty' })).toBeInTheDocument();
  });

  it('speaks Arabic', () => {
    renderJourney('ar');
    expect(screen.getByText('أهلًا دكتور.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تخطَّ المقدمة' })).toBeInTheDocument();
  });
});
