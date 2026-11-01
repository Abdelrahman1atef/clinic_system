import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DentalChartSection from '../../../components/dental/DentalChartSection';
import { AnatomicalChart } from '../../../components/dental/anatomical/AnatomicalChart';
import * as dentalApi from '../../../api/dental';
import * as documentsApi from '../../../api/documents';
import { ToastProvider } from '../../../components/ui/Toast';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
import { getPreference } from '../../../preferences/store';
import { adultTeeth, conditionFor, workFor } from './fixtures';

vi.mock('../../../api/dental');
vi.mock('../../../api/documents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/documents')>();
  return { ...actual, list: vi.fn(), toothCounts: vi.fn() };
});

/** jsdom has no PointerEvent: a MouseEvent that carries the pointer fields React reads. */
class TestPointerEvent extends MouseEvent {
  pointerId: number;
  pointerType: string;
  constructor(type: string, init: MouseEventInit & { pointerId?: number; pointerType?: string } = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? 'mouse';
  }
}
const OriginalPointerEvent = (window as { PointerEvent?: unknown }).PointerEvent;
beforeAll(() => {
  (window as { PointerEvent?: unknown }).PointerEvent = TestPointerEvent;
});
afterAll(() => {
  (window as { PointerEvent?: unknown }).PointerEvent = OriginalPointerEvent;
});

const CHART: dentalApi.DentalChart = { id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' };
const writer = { ...adminUser, roles: ['doctor'], permissions: [...adminUser.permissions, 'dental_chart:read', 'dental_chart:write'] };

const toothButton = (n: number) => document.querySelector(`g[data-tooth-number="${n}"]`) as SVGGElement | null;
const pressedTeeth = () => Array.from(document.querySelectorAll('g[data-tooth-number][aria-pressed="true"]')).map((g) => Number(g.getAttribute('data-tooth-number'))).sort((a, b) => a - b);
const drawnTeeth = () => Array.from(document.querySelectorAll('g[data-tooth-number][role="button"]')).map((g) => Number(g.getAttribute('data-tooth-number'))).sort((a, b) => a - b);

const renderSection = async (teeth: dentalApi.Tooth[], user: typeof adminUser = writer) => {
  vi.mocked(dentalApi.getChart).mockResolvedValue(CHART);
  vi.mocked(dentalApi.listTeeth).mockResolvedValue(teeth);
  vi.mocked(dentalApi.toothProcedures).mockResolvedValue([]);
  renderPage(<ToastProvider><DentalChartSection patientId="p1" /></ToastProvider>, { user });
  await screen.findByTestId('odontogram');
};

const touch = (el: Element, type: 'pointerDown' | 'pointerUp', at = { clientX: 20, clientY: 30 }) =>
  fireEvent[type](el, { pointerId: 7, pointerType: 'touch', bubbles: true, ...at });

/**
 * 021 US8 (FR-049–FR-052, FR-057, MVP v1.16 §10 rule 22): the chart section's productivity aids — status and group filters,
 * the arch switch, hidden wisdom teeth, Escape, the touch menu and the Advanced anatomy layers. Display only.
 */
describe('<DentalChartSection> — chart productivity (021 US8)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(documentsApi.toothCounts).mockReset().mockResolvedValue({});
    vi.mocked(documentsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
    vi.mocked(dentalApi.getChart).mockReset();
    vi.mocked(dentalApi.listTeeth).mockReset();
    vi.mocked(dentalApi.updateTooth).mockReset();
  });

  // Owner 2026-10-31: no inner scrollbar at normal zoom; the scroll container exists only while the chart is pinch-zoomed.
  it('has no inner scroll container at normal zoom', async () => {
    await renderSection(adultTeeth());
    const wrapper = screen.getByTestId('chart-touch');
    expect(wrapper).not.toHaveClass('overflow-auto');
    expect(wrapper.className).not.toMatch(/overflow-/);
  });

  it('selects by status and by group with the new quick filters', async () => {
    const user = userEvent.setup();
    await renderSection(adultTeeth({ 4: { status: 'implant' }, 13: { status: 'implant' }, 8: { status: 'missing' } }));
    await user.click(screen.getByRole('button', { name: 'Implants' }));
    expect(pressedTeeth()).toEqual([4, 13]);
    await user.click(screen.getByRole('button', { name: 'Clear' }));

    await user.click(screen.getByRole('button', { name: 'Upper front 6' }));
    expect(pressedTeeth()).toEqual([6, 7, 9, 10, 11]);
    await user.click(screen.getByRole('button', { name: 'Clear' }));

    await user.click(screen.getByRole('button', { name: 'Missing' }));
    expect(pressedTeeth()).toEqual([8]);
  });

  it('shows one arch or both with the arch switch', async () => {
    const user = userEvent.setup();
    await renderSection(adultTeeth());
    expect(drawnTeeth()).toHaveLength(32);
    await user.click(screen.getByRole('radio', { name: 'Upper' }));
    expect(drawnTeeth()).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    await user.click(screen.getByRole('radio', { name: 'Lower' }));
    expect(drawnTeeth()).toEqual(Array.from({ length: 16 }, (_, i) => i + 17));
    await user.click(screen.getByRole('radio', { name: 'Both' }));
    expect(drawnTeeth()).toHaveLength(32);
  });

  it('hides the wisdom teeth for a user who chose it — tooth 32 with a condition stays', async () => {
    await renderSection(adultTeeth({ 32: { conditions: [conditionFor({ tooth_record_id: 't32' })] } }), { ...writer, preferences: { hide_wisdom_teeth: true } });
    const drawn = drawnTeeth();
    expect(drawn).toContain(32);
    expect(drawn).not.toContain(1);
    expect(drawn).not.toContain(16);
    expect(drawn).not.toContain(17);
  });

  it('clears the selection with Escape on a tooth and moves between teeth with the arrows', async () => {
    const user = userEvent.setup();
    await renderSection(adultTeeth());
    await user.click(toothButton(3)!);
    expect(pressedTeeth()).toEqual([3]);
    toothButton(3)!.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(toothButton(4));
    await user.keyboard('{Escape}');
    expect(pressedTeeth()).toEqual([]);
  });

  it('opens the compact menu on a tap and every action on a long press (the status in one tap)', async () => {
    vi.mocked(dentalApi.updateTooth).mockResolvedValue({ ...adultTeeth()[13], status: 'missing', warnings: [] });
    const user = userEvent.setup();
    await renderSection(adultTeeth({ 14: { procedures: [workFor('filling', ['O'])] } }));

    // A tap: the click that follows selects the tooth, then the menu opens at the finger.
    touch(toothButton(14)!, 'pointerDown');
    touch(toothButton(14)!, 'pointerUp');
    fireEvent.click(toothButton(14)!);
    const quick = await screen.findByRole('dialog', { name: 'Tooth 14 actions' });
    expect(pressedTeeth()).toEqual([14]);
    expect(within(quick).getByRole('button', { name: 'Add condition' })).toBeInTheDocument();
    expect(within(quick).getByRole('button', { name: 'History' })).toBeInTheDocument();
    expect(within(quick).queryByRole('group', { name: 'Status' })).toBeNull();
    await user.click(within(quick).getByRole('button', { name: 'All actions' }));
    expect(within(screen.getByRole('dialog', { name: 'Tooth 14 actions' })).getByRole('group', { name: 'Status' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Tooth 14 actions' })).toBeNull());

    // A long press on 19: every action at once, and its click selects nothing more.
    touch(toothButton(19)!, 'pointerDown');
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    const all = await screen.findByRole('dialog', { name: 'Tooth 19 actions' });
    expect(pressedTeeth()).toEqual([19]);
    touch(toothButton(19)!, 'pointerUp');
    fireEvent.click(toothButton(19)!);
    expect(pressedTeeth()).toEqual([19]);

    const status = within(all).getByRole('group', { name: 'Status' });
    await user.click(within(status).getByRole('button', { name: 'Missing' }));
    await waitFor(() => expect(dentalApi.updateTooth).toHaveBeenCalledWith('t19', { status: 'missing' }));
  });

  it('offers the pulp and bone layers and the wisdom-tooth switch in Chart settings', async () => {
    const user = userEvent.setup();
    await renderSection(adultTeeth());
    await user.click(screen.getByRole('button', { name: 'Chart settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Chart settings' });
    await user.click(within(dialog).getByRole('checkbox', { name: 'Healthy pulp (Advanced style)' }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'Bone and gum line (Advanced style)' }));
    expect(getPreference('chart_layers')).toEqual(['pulp', 'bone', 'ortho']);
    await user.click(within(dialog).getByRole('checkbox', { name: /Hide wisdom teeth/ }));
    expect(getPreference('hide_wisdom_teeth')).toBe(true);
  });
});

describe('<AnatomicalChart> — pulp and bone & gum layers (FR-057)', () => {
  const teeth = adultTeeth({
    3: { procedures: [workFor('root_canal')] },
    14: { conditions: [conditionFor({ tooth_record_id: 't14', condition: 'pulpitis' })] },
    30: { status: 'missing' },
  });
  const draw = (layers: ('pulp' | 'bone' | 'ortho')[]) =>
    render(<AnatomicalChart teeth={teeth} selectedToothIds={[]} onSelect={() => undefined} labelMode="universal" layers={layers} />);

  it('draws nothing extra while the layers are off', () => {
    const { container } = draw(['ortho']);
    expect(container.querySelectorAll('[data-layer="pulp"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-layer="bone"]')).toHaveLength(0);
  });

  it('fills the healthy pulp only — not a root-canal-treated tooth, not pulpitis, not a missing tooth', () => {
    const { container } = draw(['pulp']);
    const pulps = [...container.querySelectorAll('[data-layer="pulp"]')].map((el) => Number(el.closest('[data-tooth-number]')?.getAttribute('data-tooth-number')));
    expect(pulps).toHaveLength(29);
    expect(pulps).not.toContain(3);
    expect(pulps).not.toContain(14);
    expect(pulps).not.toContain(30);
    expect(screen.getByText('Healthy pulp')).toBeInTheDocument();
  });

  it('draws the bone and the gum line across every column, gaps included', () => {
    const { container } = draw(['bone']);
    expect(container.querySelectorAll('[data-layer="bone"]')).toHaveLength(32);
    expect(container.querySelectorAll('[data-layer="bone-lines"]')).toHaveLength(32);
    expect(screen.getByText('Bone level')).toBeInTheDocument();
    expect(screen.getByText('Gum line')).toBeInTheDocument();
  });
});
