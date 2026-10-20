import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { copyFor } from '../src/i18n';
import { CopyProvider } from '../src/islands/copy';
import { Tour } from '../src/islands/Tour';
import { screensFor, srcsetOf, type ScreenManifest } from '../src/islands/tour/screens';

/**
 * 033 (T016; US4; MVP v1.28 G31): the tour shows the real screenshot of a step in the page's language (phone source on
 * narrow screens, fixed dimensions, lazy after the first), captioned as the fictional demo clinic; a step without one,
 * or whose image fails, shows the drawn screen captioned *Illustrative*.
 */
const { entry } = vi.hoisted(() => ({
  entry: (step: string, lang: string, device: 'desktop' | 'phone', widths: number[], height: number) => ({
    width: widths[1],
    height,
    files: widths.flatMap((width) => (['avif', 'webp'] as const).map((format) => ({ src: `/screens/${step}.${lang}.${device}.${width}.${format}`, width, height: Math.round((height * width) / widths[1]), format }))),
  }),
}));

vi.mock('../src/data/screens.json', () => ({
  default: {
    generated_at: '2026-10-20T00:00:00.000Z',
    git_sha: 'abc1234',
    steps: {
      today: {
        ar: { desktop: entry('today', 'ar', 'desktop', [640, 1280], 800), phone: entry('today', 'ar', 'phone', [390, 780], 1688) },
        en: { desktop: entry('today', 'en', 'desktop', [640, 1280], 800), phone: entry('today', 'en', 'phone', [390, 780], 1688) },
      },
      hub: { en: { desktop: entry('hub', 'en', 'desktop', [640, 1280], 800) } },
    },
  },
}));

const renderTour = (lang: 'en' | 'ar' = 'en') =>
  render(
    <CopyProvider copy={copyFor(lang)}>
      <Tour lang={lang} />
    </CopyProvider>
  );

describe('tour screenshots', () => {
  it('picks the page language, then the other one, else none', () => {
    const manifest = { generated_at: null, git_sha: null, steps: { hub: { en: { desktop: entry('hub', 'en', 'desktop', [640, 1280], 800) } } } } as ScreenManifest;
    expect(screensFor('hub', 'en', manifest)?.lang).toBe('en');
    expect(screensFor('hub', 'ar', manifest)?.lang).toBe('en');
    expect(screensFor('perio', 'en', manifest)).toBeNull();
    expect(srcsetOf(entry('hub', 'en', 'desktop', [640, 1280], 800), 'avif')).toBe('/screens/hub.en.desktop.640.avif 640w, /screens/hub.en.desktop.1280.avif 1280w');
  });

  it('shows the real screenshot in the page language with fixed dimensions and a phone source', () => {
    const { container } = renderTour('ar');
    const img = screen.getByRole('img', { name: copyFor('ar').tour.steps.today.title });
    expect(img).toHaveAttribute('src', '/screens/today.ar.desktop.1280.webp');
    expect(img).toHaveAttribute('width', '1280');
    expect(img).toHaveAttribute('height', '800');
    expect(img).toHaveAttribute('loading', 'eager');
    const phone = container.querySelector('source[media="(max-width: 640px)"][type="image/avif"]');
    expect(phone).toHaveAttribute('srcset', '/screens/today.ar.phone.390.avif 390w, /screens/today.ar.phone.780.avif 780w');
    expect(screen.getByText(copyFor('ar').tour.fictional)).toBeInTheDocument();
  });

  it('loads later steps lazily and falls back to the drawn screen without a capture', async () => {
    renderTour('en');
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('img', { name: 'Everything about the patient, one click away' })).toHaveAttribute('loading', 'lazy');
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('Illustrative screens')).toBeInTheDocument();
  });

  it('shows the drawn screen when an image fails to load', () => {
    renderTour('en');
    fireEvent.error(screen.getByRole('img', { name: 'Your whole day on one board' }));
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('Illustrative screens')).toBeInTheDocument();
  });
});
