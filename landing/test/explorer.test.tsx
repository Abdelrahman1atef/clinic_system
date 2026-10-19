import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import fallback from '../src/data/snapshot.fallback.json';
import { copyFor } from '../src/i18n';
import { CopyProvider } from '../src/islands/copy';
import { BodyExplorer } from '../src/islands/BodyExplorer';
import { placeRegions, anchorOf } from '../src/islands/explorer/regions';
import type { Lang, Snapshot } from '../src/data/site';

/**
 * 033 (T012; US2; MVP v1.28 G29; LANDING §5 S3): the explorer — the button list is the equal keyboard path, a region
 * shows its label card on focus or hover, choosing the head or the mouth zooms in, Escape or *Zoom out* steps back, and
 * "N workflows" counts only included coverage.
 */
const snapshot = fallback as unknown as Snapshot;
const renderExplorer = (lang: Lang = 'en') => {
  const onSelect = vi.fn();
  render(
    <CopyProvider copy={copyFor(lang)}>
      <BodyExplorer lang={lang} snapshot={snapshot} onSelect={onSelect} />
    </CopyProvider>
  );
  return { onSelect };
};
const regionButtons = () => within(screen.getByRole('list', { name: 'Choose a part of the body' }));

describe('explorer regions', () => {
  it('places every seeded region on an anchor (or none for the mind) and lists its specialties', () => {
    const placed = placeRegions(snapshot);
    const heart = placed.find((p) => p.region.slug === 'heart')!;
    expect(heart).toMatchObject({ anchor: 'chest', depth: 'body' });
    expect(heart.specialties.map((s) => s.slug)).toEqual(['cardiology']);
    expect(placed.find((p) => p.region.slug === 'gums')).toMatchObject({ anchor: 'gums', depth: 'mouth' });
    expect(placed.find((p) => p.region.slug === 'mind')).toMatchObject({ anchor: null, depth: null });
  });

  it('falls back to the slug default for an older snapshot without anchors', () => {
    expect(anchorOf({ slug: 'teeth', anchor_key: null } as never)).toBe('teeth');
    expect(anchorOf({ slug: 'unknown', anchor_key: null } as never)).toBeNull();
  });
});

describe('<BodyExplorer>', () => {
  it('shows the label card of a focused region: Cardiology, not yet', async () => {
    renderExplorer();
    regionButtons().getByRole('button', { name: 'Heart' }).focus();
    const card = await screen.findByText('Cardiology');
    expect(card.closest('li')).toHaveTextContent('Not yet');
  });

  it('counts "N workflows" from included coverage for available specialties only', async () => {
    renderExplorer();
    await userEvent.click(regionButtons().getByRole('button', { name: 'Head and neck' }));
    await userEvent.click(regionButtons().getByRole('button', { name: 'Mouth' }));
    regionButtons().getByRole('button', { name: 'Gums' }).focus();
    const periodontics = snapshot.specialties.specialties.find((s) => s.slug === 'periodontics')!;
    const included = periodontics.coverage.filter((c) => c.included).length;
    const row = (await screen.findAllByText('Periodontics')).map((el) => el.closest('li')).find((li) => li?.textContent?.includes('workflows'));
    expect(row).toHaveTextContent(`${included} workflows`);
  });

  it('works by keyboard alone: Enter zooms in, Escape zooms out', async () => {
    renderExplorer();
    const head = regionButtons().getByRole('button', { name: 'Head and neck' });
    head.focus();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('heading', { name: 'Choose a part of the head' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('heading', { name: 'Choose a part of the body' })).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Zoom out' })).not.toBeInTheDocument();
  });

  it('offers the Whole person chip and hands a chosen specialty back', async () => {
    const { onSelect } = renderExplorer();
    await userEvent.click(regionButtons().getByRole('button', { name: 'Whole person' }));
    await userEvent.click(screen.getByRole('button', { name: /General practice/ }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ slug: 'general-practice' }), expect.objectContaining({ slug: 'whole-body' }));
  });

  it('keeps the drawing left-to-right in Arabic', () => {
    renderExplorer('ar');
    const drawing = document.querySelector('svg.anatomy-body');
    expect(drawing?.closest('[dir]')?.getAttribute('dir')).toBe('ltr');
  });
});
