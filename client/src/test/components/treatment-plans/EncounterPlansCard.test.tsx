import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderPage } from '../../render';
import { EncounterPlansCard } from '../../../components/treatment-plans/EncounterPlansCard';
import * as treatmentPlansApi from '../../../api/treatment-plans';
import { resetPreferences } from '../../../preferences/store';
import { switchLanguage } from '../../setup';

/**
 * issue 111: this row had the staff-chat shape - a block-level child in a `RecordListItem` with no layout class - so the number the
 * row's `::before` draws sat on its own line above the plan line.
 *
 * The row is also the only one of the three with a second child: when `canRecord` is set and the plan has open items, an
 * open-items list renders in the same row. A plain flex row puts both children on one line and squeezes the bordered list,
 * so the row wraps and the list takes a full line. jsdom does not lay out, so these cases pin the shape the layout depends
 * on - and the second case first proves there really are two children, so the wrap assertion cannot pass on an empty row.
 */
vi.mock('../../../api/treatment-plans', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/treatment-plans')>()),
  listForPatient: vi.fn(),
}));

const plan = { id: 'tp1', plan_number: 'TP-00001', title: 'Plan', status: 'accepted', progress: { completed: 1, total: 3 } } as unknown as treatmentPlansApi.PlanSummary;
const openItem = { id: 'i1', name: 'Composite filling', tooth_number: 18, tooth_surfaces: ['M', 'O'] } as unknown as treatmentPlansApi.PlannedProcedureView;

describe('the encounter plan rows (issue 111)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({ items: [{ ...plan, open_items: [openItem] }], total: 1 } as never);
  });
  afterEach(() => {
    resetPreferences();
    vi.clearAllMocks();
  });

  it('puts the plan line on the same line as its number', async () => {
    renderPage(<EncounterPlansCard plans={[plan]} patientId="p1" />);
    const row = screen.getByText('TP-00001', { exact: false }).closest('li') as HTMLElement;
    expect(row).toHaveClass('record-list-item');
    expect(row.className).toContain('flex');
    expect(row.className).toContain('gap-ds-1');
    const line = row.firstElementChild as HTMLElement;
    expect(line.className).toContain('flex-1');
    expect(line.className).toContain('min-w-0');
  });

  it('wraps its second child onto its own line instead of laying the open items beside the plan', async () => {
    renderPage(<EncounterPlansCard plans={[plan]} patientId="p1" canRecord onRecord={vi.fn()} />);
    const item = await screen.findByText('Composite filling', { exact: false });
    const list = item.closest('ul') as HTMLElement;
    const row = list.closest('li') as HTMLElement;

    // Two children, so the wrap below is the thing being asserted rather than an empty row passing.
    expect(row.children).toHaveLength(2);
    expect(row.firstElementChild).not.toBe(list);
    expect(row.className).toContain('flex-wrap');
    expect(list.className).toContain('basis-full');
    await waitFor(() => expect(list.textContent).toContain('Composite filling'));
  });
});
