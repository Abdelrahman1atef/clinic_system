import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BodyMap } from '../../../components/derm/BodyMap';
import { BODY_SITES, SITE_SHAPES, centreOf, sideAt } from '../../../components/derm/bodySites';
import { hasWarningSigns, isFlagged } from '../../../components/derm/flags';
import type { Lesion } from '../../../api/derm';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

const lesion = (over: Partial<Lesion> = {}): Lesion => ({
  id: 'l1',
  patient_id: 'p1',
  number: 1,
  body_site: 'trunk',
  side: 'left',
  view: 'back',
  pos_x: 0.4,
  pos_y: 0.35,
  lesion_type: 'naevus',
  size_mm: 4,
  colour: 'brown',
  border: null,
  distribution: null,
  note: null,
  status: 'active',
  status_on: null,
  warning_abcde: false,
  clinical_concern: false,
  first_encounter_id: null,
  created_by: null,
  created_at: '2026-10-23T08:00:00.000Z',
  updated_at: '2026-10-23T08:00:00.000Z',
  ...over,
});

/** 038 (MVP v1.34 §27, FR-008): the body map — markers per view, pointer and keyboard placement, never mirrored. */
describe('<BodyMap>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('draws each lesion as a numbered marker on its own view', () => {
    const { container } = renderPage(<BodyMap lesions={[lesion(), lesion({ id: 'l2', number: 2, view: 'front', pos_x: 0.2 })]} />);
    const views = container.querySelectorAll('svg[role="img"]');
    expect(views).toHaveLength(2);
    expect(views[0].querySelector('[data-lesion="2"]')).not.toBeNull();
    expect(views[1].querySelector('[data-lesion="1"]')).not.toBeNull();
    expect(views[0].querySelector('[data-lesion="1"]')).toBeNull();
  });

  it('keeps the drawing left to right in Arabic', async () => {
    await switchLanguage('ar');
    const { container } = renderPage(<BodyMap lesions={[]} />);
    expect(container.querySelector('svg[role="img"]')?.closest('[dir]')?.getAttribute('dir')).toBe('ltr');
  });

  it('places a lesion from the keyboard path: site, view and side', async () => {
    const onPlace = vi.fn();
    renderPage(<BodyMap lesions={[]} onPlace={onPlace} />);
    await userEvent.selectOptions(screen.getByLabelText('Body site'), 'arm');
    await userEvent.click(screen.getByRole('radio', { name: 'Back' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Left' }));
    await userEvent.click(screen.getByRole('button', { name: 'Place lesion' }));
    expect(onPlace).toHaveBeenCalledWith(expect.objectContaining({ body_site: 'arm', view: 'back', side: 'left' }));
    const { pos_x } = onPlace.mock.calls[0][0];
    // On the back view the patient's left is on the viewer's left.
    expect(pos_x).toBeLessThan(0.5);
  });

  it('offers no placement without the recording grant', () => {
    renderPage(<BodyMap lesions={[]} />);
    expect(screen.queryByRole('button', { name: 'Place lesion' })).not.toBeInTheDocument();
  });

  it('selects a lesion from its marker', () => {
    const onSelect = vi.fn();
    const { container } = renderPage(<BodyMap lesions={[lesion()]} onSelectLesion={onSelect} />);
    fireEvent.click(container.querySelector('[data-lesion="1"]')!);
    expect(onSelect).toHaveBeenCalledWith('l1');
  });
});

describe('body sites and flags', () => {
  it('lists the 36 BAD body sites, every one drawn on at least one view', () => {
    expect(BODY_SITES).toHaveLength(36);
    const drawn = new Set(SITE_SHAPES.map((s) => s.site));
    const undrawn = BODY_SITES.filter((s) => !drawn.has(s.slug)).map((s) => s.slug);
    // Sites too small for a whole-body outline are chosen from the list (placed at the centre of their view).
    expect(undrawn.sort()).toEqual(['eye', 'mouth', 'penis', 'scrotum', 'teeth_gingivae', 'tongue', 'vulva']);
  });

  it('works out the side of a point on each view', () => {
    expect(sideAt(40, 'front', true)).toBe('right');
    expect(sideAt(160, 'front', true)).toBe('left');
    expect(sideAt(40, 'back', true)).toBe('left');
    expect(sideAt(100, 'front', true)).toBe('midline');
    expect(sideAt(40, 'front', false)).toBe('none');
  });

  it('puts a keyboard-placed lesion on the chosen side', () => {
    const right = centreOf('thigh', 'front', 'right')!;
    const left = centreOf('thigh', 'front', 'left')!;
    expect(right.pos_x).toBeLessThan(0.5);
    expect(left.pos_x).toBeGreaterThan(0.5);
    expect(centreOf('foot_plantar', 'front', 'none')).toBeNull();
    // Every site can be placed from the keyboard on each of its views (small sites at their nearest drawn area).
    for (const s of BODY_SITES) for (const v of s.views) expect(centreOf(s.slug, v, 'none')).not.toBeNull();
  });

  it('mirrors the server rule for warning signs (DM5)', () => {
    expect(hasWarningSigns({ asymmetry: 'yes' }, 2)).toBe(true);
    expect(hasWarningSigns({ asymmetry: 'no', evolving: 'not_assessed' }, 6)).toBe(true);
    expect(hasWarningSigns({ asymmetry: 'no' }, 5.9)).toBe(false);
    expect(isFlagged({ status: 'active', warning_abcde: false, clinical_concern: true })).toBe(true);
    expect(isFlagged({ status: 'excised', warning_abcde: true, clinical_concern: false })).toBe(false);
  });
});
