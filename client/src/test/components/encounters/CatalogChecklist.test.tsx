import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CatalogChecklist } from '../../../components/encounters/findings/CatalogChecklist';
import * as catalogApi from '../../../api/clinical-catalog';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/clinical-catalog');

const item = (id: string, kind: catalogApi.CatalogItem['kind'], name: string, code: string | null = null): catalogApi.CatalogItem =>
  ({ id, kind, code_system: code ? 'icd10cm' : 'local', code, name, name_ar: `${name} ع`, synonyms: [], dental_condition: null, tooth_status: null, is_system: true, is_active: true }) as unknown as catalogApi.CatalogItem;

/** Owner's request 2026-11-23: the visit shows every catalogue entry of the card's kinds, to tick instead of typing. */
describe('<CatalogChecklist>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('lists every entry of each kind (all pages), ticks those on the visit and adds a ticked one', async () => {
    const symptoms = Array.from({ length: 101 }, (_, i) => item(`s${i}`, 'symptom', `Symptom ${i}`));
    vi.mocked(catalogApi.list).mockImplementation(async (q = {}) => {
      if (q.kind === 'symptom') {
        const page = q.page ?? 1;
        return { items: symptoms.slice((page - 1) * 100, page * 100), total: symptoms.length, page, limit: 100 } as never;
      }
      return { items: [item('g1', 'sign', 'Swelling')], total: 1, page: 1, limit: 100 } as never;
    });
    const onPick = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderPage(<CatalogChecklist kinds={['symptom', 'sign']} onThisVisit={(i) => i.id === 's0'} onPick={onPick} />);

    const list = await screen.findByTestId('catalog-checklist');
    await waitFor(() => expect(within(list).getAllByRole('checkbox')).toHaveLength(102));
    expect(within(list).getByRole('heading', { name: 'Choose from the full list (102)' })).toBeInTheDocument();
    expect(within(list).getByRole('group', { name: 'Symptoms' })).toBeInTheDocument();
    expect(within(list).getByRole('group', { name: 'Signs' })).toBeInTheDocument();
    expect(catalogApi.list).toHaveBeenCalledWith({ kind: 'symptom', page: 2, limit: 100 });

    const first = within(list).getByRole('checkbox', { name: /Symptom 0\b/ });
    expect(first).toBeChecked();
    expect(first).toBeDisabled();
    await user.click(within(list).getByRole('checkbox', { name: /Swelling/ }));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'g1' }));
  });

  it('shows nothing when the catalogue has no entries of the kind', async () => {
    vi.mocked(catalogApi.list).mockResolvedValue({ items: [], total: 0, page: 1, limit: 100 } as never);
    renderPage(<CatalogChecklist kinds={['diagnosis']} onThisVisit={() => false} onPick={vi.fn()} />);
    await waitFor(() => expect(catalogApi.list).toHaveBeenCalledWith({ kind: 'diagnosis', page: 1, limit: 100 }));
    expect(screen.queryByTestId('catalog-checklist')).toBeNull();
  });
});
