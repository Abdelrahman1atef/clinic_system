import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { drugCatalogApi } from '../../../api/drug-catalog';
import { DrugCombobox } from '../../../components/prescriptions/DrugCombobox';
import { ItemRow } from '../../../components/prescriptions/ItemRow';
import { lineOfDrug, lineOfTyped } from '../../../components/prescriptions/lines';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { amoxicillin } from './fixtures';

vi.mock('../../../api/drug-catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/drug-catalog')>();
  return { ...actual, drugCatalogApi: { search: vi.fn(), mostUsed: vi.fn(), list: vi.fn(), create: vi.fn(), update: vi.fn(), activate: vi.fn(), deactivate: vi.fn() } };
});

/** 053 (MVP v1.51 §28 RX6, RX12–RX13): a prescription line and the drug picker. */
describe('prescription line and drug picker', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
  });

  it('shows a catalogue drug by its Latin generic name and keeps the quantity on the regimen', async () => {
    const onChange = vi.fn();
    renderPage(<ul><ItemRow line={lineOfDrug(amoxicillin)} position={1} language="ar" onChange={onChange} onRemove={() => undefined} /></ul>);
    expect(screen.getByText('Amoxicillin 500 mg')).toBeInTheDocument();
    expect(screen.queryByLabelText('Generic name')).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('How often'), 'bid');
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ frequency: 'bid', quantity: '10' }));
    // Arabic directions first when the prescription prints in Arabic.
    const labels = screen.getAllByText(/^Directions/).map((el) => el.textContent);
    expect(labels[0]).toMatch(/Arabic/);
  });

  it('asks a typed drug for its name, form and strength, and drops the days for a single dose', () => {
    const typed = { ...lineOfTyped('Salt rinse'), frequency: 'stat' as const };
    renderPage(<ul><ItemRow line={typed} position={2} language="en" onChange={() => undefined} onRemove={() => undefined} /></ul>);
    expect(screen.getByText('Typed drug — not checked')).toBeInTheDocument();
    expect(screen.getByLabelText('Generic name')).toHaveValue('Salt rinse');
    expect(screen.getByLabelText(/^Form/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Days')).not.toBeInTheDocument();
  });

  it('lists the clinic\'s most used on focus, searches as you type and offers a typed drug', async () => {
    vi.mocked(drugCatalogApi.mostUsed).mockResolvedValue([amoxicillin]);
    vi.mocked(drugCatalogApi.search).mockResolvedValue([]);
    const onPick = vi.fn();
    const onTyped = vi.fn();
    renderPage(<DrugCombobox onPick={onPick} onTyped={onTyped} />);
    await userEvent.click(screen.getByLabelText('Add a drug'));
    await userEvent.click(await screen.findByRole('option', { name: /Amoxicillin 500 mg/ }));
    expect(onPick).toHaveBeenCalledWith(amoxicillin);
    await userEvent.type(screen.getByLabelText('Add a drug'), 'Herbal');
    await waitFor(() => expect(drugCatalogApi.search).toHaveBeenCalledWith('Herbal'));
    await userEvent.click(await screen.findByRole('option', { name: /Add "Herbal" as a typed drug/ }));
    expect(onTyped).toHaveBeenCalledWith('Herbal');
    expect(screen.getByText(/Controlled drugs are prescribed through the national platform/)).toBeInTheDocument();
  });
});
