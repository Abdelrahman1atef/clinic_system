import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import fallback from '../src/data/snapshot.fallback.json';
import { copyFor } from '../src/i18n';
import { CopyProvider } from '../src/islands/copy';
import { BodyExplorer } from '../src/islands/BodyExplorer';
import { placeRegions, anchorOf } from '../src/islands/explorer/regions';
import { track } from '../src/islands/track';
import type { Lang, Snapshot } from '../src/data/site';

vi.mock('../src/islands/track', () => ({ track: vi.fn() }));

/**
 * 033 (T012; US2; MVP v1.28 G29; LANDING §5 S3): the explorer — the button list is the equal keyboard path, a region
 * shows its label card on focus or hover, choosing the head or the mouth zooms in, Escape or *Zoom out* steps back, and
 * "N workflows" counts only included coverage.
 */
const snapshot = fallback as unknown as Snapshot;
const renderExplorer = (lang: Lang = 'en', source: Snapshot = snapshot) => {
  const onSelect = vi.fn();
  render(
    <CopyProvider copy={copyFor(lang)}>
      <BodyExplorer lang={lang} snapshot={source} onSelect={onSelect} />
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

// ---- 036 (MVP v1.32 G33–G34): the layered figure --------------------------------------------------------------------

const organs = (part: string) => [...document.querySelectorAll<SVGElement>(`.anatomy-organ[data-part="${part}"]`)];
const organ = (part: string) => organs(part)[0];
const drawing = () => document.querySelector<SVGSVGElement>('svg.anatomy-body')!;
const layers = () => screen.queryByRole('radiogroup', { name: 'Body layer' });

describe('<BodyExplorer> organs as regions (036 T004; US1)', () => {
  it('draws the organs on their anchors, decorative for assistive technology', () => {
    renderExplorer();
    expect(drawing()).toHaveAttribute('aria-hidden', 'true');
    expect(organ('heart')).toHaveAttribute('data-anchor', 'chest');
    expect(organs('lung').map((el) => el.getAttribute('data-anchor'))).toEqual(['lungs', 'lungs']);
    expect(organs('kidney')).toHaveLength(2);
    expect(organs('joint')).toHaveLength(6);
  });

  it('lights the heart and shows its label card when the pointer rests on it', async () => {
    renderExplorer();
    fireEvent.pointerEnter(organ('heart'));
    const card = await screen.findByText('Cardiology');
    expect(card.closest('li')).toHaveTextContent('Not yet');
    expect(organ('heart')).toHaveClass('is-live', 'is-lit');
  });

  it("lists the kidneys' specialties when a kidney is clicked", async () => {
    renderExplorer();
    fireEvent.click(organs('kidney')[1]);
    expect(await screen.findByRole('heading', { name: /Kidneys and urinary tract/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Urology/ })).toBeInTheDocument();
  });

  it('keeps an organ without specialties drawn but quiet (FR-004)', () => {
    const quiet = structuredClone(snapshot);
    quiet.specialties.regions = quiet.specialties.regions.map((r) => (r.slug === 'kidneys' ? { ...r, specialties: [] } : r));
    renderExplorer('en', quiet);
    expect(organs('kidney')).toHaveLength(2);
    for (const kidney of organs('kidney')) expect(kidney).not.toHaveClass('is-live');
    fireEvent.click(organs('kidney')[0]);
    expect(screen.queryByRole('heading', { name: /Kidneys and urinary tract/ })).not.toBeInTheDocument();
    expect(document.querySelector('.anatomy-hit[data-anchor="kidneys"]')).toBeNull();
  });

  it('keeps a chosen organ lit at full strength while the skeleton is in front (FR-005)', async () => {
    renderExplorer();
    await userEvent.click(regionButtons().getByRole('button', { name: 'Heart' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Skeleton' }));
    expect(organ('heart')).toHaveClass('is-lit');
    expect(organ('heart').getAttribute('class')).not.toMatch(/\bopacity-/);
    expect(organ('liver').getAttribute('class')).toMatch(/\bopacity-/);
  });
});

describe('<BodyExplorer> layer choice (036 T005; US2)', () => {
  it('offers Skin, Skeleton and Organs as one choice, Organs first', () => {
    renderExplorer();
    const group = layers()!;
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Skin', 'Skeleton', 'Organs']);
    expect(within(group).getByRole('radio', { name: 'Organs' })).toHaveAttribute('aria-checked', 'true');
    expect(drawing()).toHaveAttribute('data-layer', 'organs');
  });

  it('moves and chooses with the arrow keys, and the drawing follows', async () => {
    renderExplorer();
    within(layers()!).getByRole('radio', { name: 'Organs' }).focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(screen.getByRole('radio', { name: 'Skeleton' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Skeleton' })).toHaveFocus();
    expect(drawing()).toHaveAttribute('data-layer', 'skeleton');
    await userEvent.keyboard('{ArrowLeft}');
    expect(drawing()).toHaveAttribute('data-layer', 'skin');
    expect(document.querySelector('.anatomy-skin')).toHaveClass('is-skin');
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    expect(drawing()).toHaveAttribute('data-layer', 'organs');
    expect(document.querySelector('.anatomy-skin')).not.toHaveClass('is-skin');
  });

  it('shows the choice at body depth only and keeps it across the zoom (FR-009)', async () => {
    renderExplorer();
    await userEvent.click(screen.getByRole('radio', { name: 'Skeleton' }));
    await userEvent.click(regionButtons().getByRole('button', { name: 'Head and neck' }));
    expect(layers()).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(screen.getByRole('radio', { name: 'Skeleton' })).toHaveAttribute('aria-checked', 'true');
    expect(drawing()).toHaveAttribute('data-layer', 'skeleton');
  });

  it('changes only the picture: the chosen region and its list stay, and no event is sent (FR-008)', async () => {
    renderExplorer();
    await userEvent.click(regionButtons().getByRole('button', { name: 'Heart' }));
    expect(screen.getByRole('button', { name: /Cardiology/ })).toBeInTheDocument();
    const sent = vi.mocked(track).mock.calls.length;
    await userEvent.click(screen.getByRole('radio', { name: 'Skin' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Organs' }));
    expect(screen.getByRole('button', { name: /Cardiology/ })).toBeInTheDocument();
    expect(regionButtons().getByRole('button', { name: 'Heart' })).toHaveAttribute('aria-pressed', 'true');
    expect(vi.mocked(track).mock.calls.length).toBe(sent);
  });

  it('reads the choice in Arabic and keeps the drawing left-to-right (FR-011)', () => {
    renderExplorer('ar');
    const group = screen.getByRole('radiogroup', { name: 'طبقة الجسم' });
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual(['الجلد', 'الهيكل العظمي', 'الأعضاء']);
    expect(drawing().closest('[dir]')?.getAttribute('dir')).toBe('ltr');
  });
});

describe('<BodyExplorer> motion hooks (036 T007; US3)', () => {
  it('marks the heart and lungs for motion, and the pointed organ to keep moving', () => {
    renderExplorer();
    expect(organ('heart')).toHaveClass('anatomy-heart');
    for (const lung of organs('lung')) expect(lung).toHaveClass('anatomy-lung');
    fireEvent.pointerEnter(organ('heart'));
    expect(organ('heart')).toHaveClass('is-pointed');
    fireEvent.pointerLeave(organ('heart'));
    expect(organ('heart')).not.toHaveClass('is-pointed');
  });

  it('lights a chosen heart without moving it', () => {
    renderExplorer();
    fireEvent.click(organ('heart'));
    expect(organ('heart')).toHaveClass('is-lit');
    expect(organ('heart')).not.toHaveClass('is-pointed');
  });

  it('replays the opening motion when the body comes back (a new organs group)', async () => {
    renderExplorer();
    const first = document.querySelector('g.anatomy-organs');
    expect(first).not.toBeNull();
    await userEvent.click(regionButtons().getByRole('button', { name: 'Head and neck' }));
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    const again = document.querySelector('g.anatomy-organs');
    expect(again).not.toBeNull();
    expect(again).not.toBe(first);
  });
});
