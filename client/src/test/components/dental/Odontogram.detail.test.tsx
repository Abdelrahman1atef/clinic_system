import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../../../i18n';
import Odontogram from '../../../components/dental/Odontogram';
import ToothPanel from '../../../components/dental/ToothPanel';
import { ToastProvider } from '../../../components/ui/Toast';
import { conditionText } from '../../../components/dental/chartText';
import * as dentalApi from '../../../api/dental';
import type { Tooth } from '../../../api/dental';
import { conditionFor, toothFor, workFor } from './fixtures';

vi.mock('../../../api/dental');

const t = i18n.t.bind(i18n);
const draw = (teeth: Tooth[]) => render(<Odontogram teeth={teeth} selectedToothIds={[]} onSelect={() => {}} labelMode="universal" />).container;
const toothOf = (c: HTMLElement, n: number) => c.querySelector(`g[data-tooth-number="${n}"]`) as SVGGElement;
const surfaceOf = (c: HTMLElement, n: number, s: string) => toothOf(c, n).querySelector(`[data-surface="${s}"]`) as SVGElement;

/** 021 US5 (FR-035, MVP v1.16 *drawing additions*): the Basic style draws the crown-level detail. */
describe('<Odontogram> condition detail (021 US5)', () => {
  it('fills each caries surface by its depth — ICDAS 2 on M lighter than ICDAS 5 / D2 on O (scenario 1)', () => {
    const c = draw([toothFor(14, { conditions: [conditionFor({ surfaces: ['M', 'O'], surface_details: { M: { icdas: 2 }, O: { icdas: 5, radiographic_depth: 'D2' } } })] })]);
    expect(surfaceOf(c, 14, 'M')).toHaveAttribute('data-depth', '1');
    expect(surfaceOf(c, 14, 'O')).toHaveAttribute('data-depth', '3');
    expect(surfaceOf(c, 14, 'M').getAttribute('class')).toContain('opacity-35');
    expect(surfaceOf(c, 14, 'O').getAttribute('class')).toContain('opacity-90');
    for (const s of ['M', 'O']) expect(surfaceOf(c, 14, s).getAttribute('class')).toContain('fill-danger');
  });

  it('draws a condition without detail exactly as before (FR-036)', () => {
    const c = draw([toothFor(14, { conditions: [conditionFor({ surfaces: ['O'] })] })]);
    expect(surfaceOf(c, 14, 'O')).not.toHaveAttribute('data-depth');
    expect(surfaceOf(c, 14, 'O')).toHaveAttribute('opacity', '0.7');
    expect(toothOf(c, 14).querySelector('[data-detail]')).toBeNull();
  });

  it('rings the restoration edge of a secondary caries (scenario 2) and bands the margin under a crown', () => {
    const c = draw([
      toothFor(14, { procedures: [workFor('filling', ['O'])], conditions: [conditionFor({ surfaces: ['O'], secondary: true })] }),
      toothFor(3, { procedures: [workFor('crown')], conditions: [conditionFor({ id: 'c2', surfaces: [], under_crown: true })] }),
    ]);
    const ring = toothOf(c, 14).querySelector('[data-detail="secondary"]')!;
    expect(ring).toHaveAttribute('data-ring-surface', 'O');
    expect(ring.getAttribute('class')).toContain('fill-none');
    expect(ring.getAttribute('class')).toContain('stroke-danger');
    // The ring sits above the filling, so it shows at the filling's edge.
    const fill = toothOf(c, 14).querySelector('[data-work="fill"]')!;
    expect(fill.compareDocumentPosition(ring) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toothOf(c, 3).querySelector('[data-detail="under_crown"]')).not.toBeNull();
    expect(toothOf(c, 14).querySelector('[data-detail="under_crown"]')).toBeNull();
  });

  it('draws a monitored detail in the monitoring colour and ignores treated conditions', () => {
    const c = draw([
      toothFor(14, { conditions: [conditionFor({ surfaces: ['O'], status: 'monitoring', secondary: true })] }),
      toothFor(13, { conditions: [conditionFor({ surfaces: ['O'], status: 'treated', secondary: true, surface_details: { O: { icdas: 6 } } })] }),
    ]);
    expect(toothOf(c, 14).querySelector('[data-detail="secondary"]')!.getAttribute('class')).toContain('stroke-warning');
    expect(toothOf(c, 13).querySelector('[data-detail]')).toBeNull();
    expect(toothOf(c, 13).querySelector('[data-depth]')).toBeNull();
  });

  it('adds legend entries for the detail on the chart only', () => {
    const plain = draw([toothFor(14)]);
    expect(plain.querySelector('[data-legend="caries_depth"]')).toBeNull();
    const c = draw([toothFor(14, { conditions: [conditionFor({ surfaces: ['O'], surface_details: { O: { icdas: 3 } }, secondary: true, under_crown: true })] })]);
    for (const key of ['caries_depth', 'secondary_caries', 'under_crown']) expect(c.querySelector(`[data-legend="${key}"]`)).not.toBeNull();
    // Lesion shapes are root-level: the Basic legend never lists them.
    expect(c.querySelector('[data-legend^="lesion_"]')).toBeNull();
  });

  it('names the detail in the tooltip', () => {
    const c = draw([
      toothFor(14, { conditions: [conditionFor({ surfaces: ['M', 'O'], surface_details: { M: { icdas: 2 }, O: { icdas: 5, radiographic_depth: 'D2' } }, secondary: true })] }),
      toothFor(3, { conditions: [conditionFor({ id: 'c2', condition: 'pulpitis', detail: 'irreversible' })] }),
    ]);
    expect(toothOf(c, 14).querySelector('title')!.textContent).toContain('Secondary caries (M ICDAS 2, O ICDAS 5 D2)');
    expect(toothOf(c, 3).querySelector('title')!.textContent).toContain('Irreversible pulpitis');
  });
});

describe('condition detail in words (021 US5, scenario 3)', () => {
  it('names each detail, the lesion type and the caries flags', () => {
    expect(conditionText(conditionFor({ condition: 'pulpitis', detail: 'irreversible' }), t)).toBe('Irreversible pulpitis');
    expect(conditionText(conditionFor({ condition: 'abscess', detail: 'chronic_apical' }), t)).toBe('Chronic apical abscess');
    expect(conditionText(conditionFor({ condition: 'periapical_lesion', detail: 'symptomatic_apical_periodontitis', lesion_type: 'cyst' }), t)).toBe(
      'Symptomatic apical periodontitis (cyst)',
    );
    expect(conditionText(conditionFor({ condition: 'periapical_lesion', lesion_type: 'granuloma' }), t)).toBe('Periapical lesion (granuloma)');
    expect(conditionText(conditionFor({ condition: 'caries', surfaces: ['O'], under_crown: true }), t)).toBe('Caries under a crown (O)');
    expect(conditionText(conditionFor({ condition: 'caries', surfaces: [], surface_details: { O: { icdas: 4 } } }), t)).toBe('Caries (O ICDAS 4)');
    expect(conditionText(conditionFor({ condition: 'fracture', surfaces: ['M', 'O'] }), t)).toBe('Fracture (M, O)');
  });

  it('follows the interface language', async () => {
    await i18n.changeLanguage('ar');
    expect(conditionText(conditionFor({ condition: 'pulpitis', detail: 'irreversible' }), t)).toBe('التهاب اللب غير العكوس');
    await i18n.changeLanguage('en');
  });

  it('reads "Irreversible pulpitis" in the tooth panel', () => {
    vi.mocked(dentalApi.toothProcedures).mockResolvedValue([]);
    render(
      <MemoryRouter>
        <ToastProvider>
          <ToothPanel tooth={toothFor(3, { conditions: [conditionFor({ condition: 'pulpitis', detail: 'irreversible' })] })} canWrite={false} onUpdated={() => {}} onAddCondition={() => {}} onEditCondition={() => {}} />
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(screen.getByRole('cell', { name: 'Irreversible pulpitis' })).toBeInTheDocument();
  });
});
