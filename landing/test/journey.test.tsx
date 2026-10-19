import { beforeEach, describe, expect, it } from 'vitest';
import { screen, within, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import fallback from '../src/data/snapshot.fallback.json';
import { copyFor } from '../src/i18n';
import { Journey } from '../src/islands/Journey';
import type { Snapshot } from '../src/data/site';

/** 031 (US1; LANDING §2, §5, §6.2; contracts/landing.md): the "Hi, Doc" journey. */
const snapshot = fallback as unknown as Snapshot;
const renderJourney = (lang: 'en' | 'ar' = 'en', signup: string | null = 'http://app.test/signup?lang=en') =>
  render(<Journey lang={lang} copy={copyFor(lang)} snapshot={snapshot} apiBase="http://api.test" signupBase={signup} whatsapp="" />);

describe('<Journey>', () => {
  beforeEach(() => {
    sessionStorage.clear();
    window.history.replaceState(null, '', '/');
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

  it('explores by body: a region lists its specialties with their status', async () => {
    renderJourney();
    await userEvent.click(screen.getByRole('button', { name: 'Explore my specialty' }));
    await userEvent.click(screen.getByRole('button', { name: 'Explore the body' }));
    // 033 (G29): the body, then the head, then the mouth
    await userEvent.click(within(screen.getByRole('list', { name: 'Choose a part of the body' })).getByRole('button', { name: 'Head and neck' }));
    expect(screen.getByRole('heading', { name: 'Choose a part of the head' })).toHaveFocus();
    await userEvent.click(within(screen.getByRole('list', { name: 'Choose a part of the body' })).getByRole('button', { name: 'Mouth' }));
    const periodontics = screen.getByRole('button', { name: /Periodontics/ });
    expect(within(periodontics).getByText('Available')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Orthodontics/ })).toHaveTextContent('Partly covered');
  });

  it('shows "This is your clinic" for an available specialty, with the tour and a trial link carrying it', async () => {
    renderJourney();
    await userEvent.click(screen.getByRole('button', { name: 'Skip intro' }));
    await userEvent.click(screen.getByRole('button', { name: 'Browse all specialties' }));
    await userEvent.click(screen.getByRole('button', { name: /Periodontics/ }));
    expect(screen.getByRole('heading', { name: 'Built for Periodontics.' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start free trial' })).toHaveAttribute('href', 'http://app.test/signup?lang=en&s=periodontics');
    expect(window.location.search).toBe('?s=periodontics');
    await userEvent.click(screen.getByRole('button', { name: 'Take the 2-minute tour' }));
    expect(screen.getByText('Step 1 of 7')).toBeInTheDocument();
  });

  it('shows included and not-yet lists for a partial specialty', async () => {
    renderJourney();
    await userEvent.click(screen.getByRole('button', { name: 'Skip intro' }));
    await userEvent.click(screen.getByRole('button', { name: 'Browse all specialties' }));
    await userEvent.click(screen.getByRole('button', { name: /Orthodontics/ }));
    expect(screen.getByRole('heading', { name: 'Included today' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Not yet' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: "Tell us what's missing" })).toHaveAttribute('href', '/en/specialties/request/?s=orthodontics');
  });

  it('is honest about a requested specialty and offers the request form, no trial', async () => {
    renderJourney();
    await userEvent.click(screen.getByRole('button', { name: 'Skip intro' }));
    await userEvent.click(screen.getByRole('button', { name: 'Browse all specialties' }));
    await userEvent.click(screen.getByRole('button', { name: /Dermatology/ }));
    expect(screen.getByRole('heading', { name: "We're not there yet." })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Request my specialty' })).toHaveAttribute('href', '/en/specialties/request/?s=dermatology');
    expect(screen.queryByRole('link', { name: 'Start free trial' })).not.toBeInTheDocument();
    expect(screen.queryByText(/doctors have asked/)).not.toBeInTheDocument();
  });

  it('opens on the specialty named in the address', () => {
    window.history.replaceState(null, '', '/?s=orthodontics');
    renderJourney();
    expect(screen.getByRole('heading', { name: 'Covered by our dental module.' })).toBeInTheDocument();
  });

  it('offers only Book a demo when sign-up is off', async () => {
    window.history.replaceState(null, '', '/?s=periodontics');
    renderJourney('en', null);
    expect(screen.queryByRole('link', { name: 'Start free trial' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Book a demo' })).toBeInTheDocument();
  });

  it('speaks Arabic', () => {
    renderJourney('ar');
    expect(screen.getByText('أهلًا دكتور.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تخطَّ المقدمة' })).toBeInTheDocument();
  });
});
