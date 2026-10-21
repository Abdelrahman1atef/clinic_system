import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Combobox, type ComboboxProps } from '../src';
import { switchLanguage } from './setup';

/** 017 research R7 / contracts/ui.md §1. */
const ITEMS = ['K02.1', 'K02.52', 'K04.0'];

function setup(props: Partial<ComboboxProps<string>> = {}) {
  const loadOptions = vi.fn(async (q: string) => ITEMS.filter((c) => c.toLowerCase().includes(q.toLowerCase())));
  const onSelect = vi.fn();
  const utils = render(
    <Combobox
      name="cb"
      label="Search findings"
      loadOptions={loadOptions}
      getKey={(c) => c}
      renderOption={(c) => <span>{c}</span>}
      onSelect={onSelect}
      {...props}
    />
  );
  return { loadOptions, onSelect, ...utils };
}

const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
const fakeUser = () => userEvent.setup();

afterEach(() => {
  vi.useRealTimers();
});

describe('<Combobox>', () => {
  it('exposes the combobox / listbox / option roles and aria state', async () => {
    const user = fakeUser();
    setup();
    const input = screen.getByRole('combobox', { name: 'Search findings' });
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(input).toHaveAttribute('aria-autocomplete', 'list');
    await user.type(input, 'k0');
    await flush();
    expect(input).toHaveAttribute('aria-expanded', 'true');
    const list = screen.getByRole('listbox');
    expect(input).toHaveAttribute('aria-controls', list.id);
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(3);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(input).toHaveAttribute('aria-activedescendant', options[0].id);
  });

  it('moves with ↑/↓/Home/End (wrapping) and selects with Enter, then clears the query', async () => {
    const user = fakeUser();
    const { onSelect } = setup();
    const input = screen.getByRole('combobox');
    await user.type(input, 'k0');
    await flush();
    await user.keyboard('{ArrowDown}');
    expect(input).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[1].id);
    await user.keyboard('{End}');
    expect(input).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[2].id);
    await user.keyboard('{ArrowDown}');
    expect(input).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[0].id);
    await user.keyboard('{ArrowUp}');
    expect(input).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[2].id);
    await user.keyboard('{Home}');
    expect(input).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[0].id);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onSelect).toHaveBeenCalledWith('K02.52');
    expect(input).toHaveValue('');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('closes on the first Escape and clears on the second', async () => {
    const user = fakeUser();
    setup();
    const input = screen.getByRole('combobox');
    await user.type(input, 'k0');
    await flush();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(input).toHaveValue('k0');
    await user.keyboard('{Escape}');
    expect(input).toHaveValue('');
  });

  it('opens again on ↓ after Escape closed it, with the answer for the term in the field', async () => {
    const user = fakeUser();
    setup();
    const input = screen.getByRole('combobox');
    await user.type(input, 'k04');
    await flush();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    await user.keyboard('{ArrowDown}');
    await flush();
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['K04.0']);
  });

  it('closes on an outside pointer press', async () => {
    const user = fakeUser();
    setup();
    await user.type(screen.getByRole('combobox'), 'k0');
    await flush();
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    await user.click(document.body);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('debounces typing into one request', async () => {
    vi.useFakeTimers();
    const { loadOptions } = setup();
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    for (const text of ['k', 'k0', 'k02']) fireEvent.change(input, { target: { value: text } });
    expect(loadOptions).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(249); });
    expect(loadOptions).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(2); });
    expect(loadOptions).toHaveBeenCalledTimes(1);
    expect(loadOptions).toHaveBeenCalledWith('k02');
  });

  it('drops a stale response that arrives after a newer one', async () => {
    const user = fakeUser();
    const resolvers: Record<string, (v: string[]) => void> = {};
    const loadOptions = vi.fn((q: string) => new Promise<string[]>((resolve) => { resolvers[q] = resolve; }));
    setup({ loadOptions });
    const input = screen.getByRole('combobox');
    await user.type(input, 'a');
    await flush();
    await user.type(input, 'b');
    await flush();
    expect(loadOptions).toHaveBeenCalledTimes(2);
    await act(async () => { resolvers.ab(['FRESH']); });
    await act(async () => { resolvers.a(['STALE']); });
    expect(screen.getByText('FRESH')).toBeInTheDocument();
    expect(screen.queryByText('STALE')).not.toBeInTheDocument();
  });

  // Audit 2026-10-19 (A13-01): typing "K04.0" + Enter quickly picked an option of the previous term's list.
  it('does not select from the previous term’s results while the new term waits for its debounce', async () => {
    const user = fakeUser();
    const { onSelect } = setup();
    const input = screen.getByRole('combobox');
    await user.type(input, 'k02');
    await flush();
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['K02.1', 'K02.52']);
    await user.clear(input);
    await user.type(input, 'k04{Enter}');
    expect(onSelect).not.toHaveBeenCalled();
    expect(input).toHaveValue('k04');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(input).not.toHaveAttribute('aria-activedescendant');
    await flush();
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['K04.0']);
    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('K04.0');
  });

  it('does not select anything while the request for the current term is in flight, nor submit the form', async () => {
    const user = fakeUser();
    const resolvers: Record<string, (v: string[]) => void> = {};
    const loadOptions = vi.fn((q: string) => new Promise<string[]>((resolve) => { resolvers[q] = resolve; }));
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    const onSelect = vi.fn();
    render(
      <form onSubmit={onSubmit}>
        <Combobox name="cb" label="Search findings" loadOptions={loadOptions} getKey={(c) => c} renderOption={(c) => <span>{c}</span>} onSelect={onSelect} />
      </form>
    );
    const input = screen.getByRole('combobox');
    await user.type(input, 'k0');
    await flush();
    await act(async () => { resolvers.k0(['K02.1', 'K04.0']); });
    expect(screen.getAllByRole('option')).toHaveLength(2);
    await user.type(input, '4');
    await flush();
    expect(loadOptions).toHaveBeenLastCalledWith('k04');
    await user.keyboard('{Enter}');
    expect(onSelect).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    await act(async () => { resolvers.k04(['K04.0']); });
    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledWith('K04.0');
  });

  it('with minChars=0 loads the list on focus', async () => {
    const user = fakeUser();
    const { loadOptions } = setup({ minChars: 0 });
    await user.click(screen.getByRole('combobox'));
    await screen.findAllByRole('option');
    expect(loadOptions).toHaveBeenCalledWith('');
    expect(screen.getAllByRole('option')).toHaveLength(3);
  });

  it('does not load below minChars', async () => {
    const user = fakeUser();
    const { loadOptions } = setup({ minChars: 2 });
    await user.type(screen.getByRole('combobox'), 'k');
    await flush();
    expect(loadOptions).not.toHaveBeenCalled();
  });

  it('offers the footer as the last option, reachable and selectable by keyboard', async () => {
    const user = fakeUser();
    const footerSelect = vi.fn();
    const { onSelect } = setup({ footer: (q) => ({ label: `Add "${q}" as free text`, onSelect: footerSelect }) });
    const input = screen.getByRole('combobox');
    await user.type(input, 'k04');
    await flush();
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(2);
    expect(options[1]).toHaveTextContent('Add "k04" as free text');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(footerSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
    expect(input).toHaveValue('');
  });

  it('shows the empty label when nothing matches and there is no footer', async () => {
    const user = fakeUser();
    setup({ emptyLabel: 'Nothing found' });
    await user.type(screen.getByRole('combobox'), 'zzz');
    await flush();
    expect(screen.getByText('Nothing found')).toBeInTheDocument();
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });

  it('announces the result count in a polite live region', async () => {
    const user = fakeUser();
    setup();
    await user.type(screen.getByRole('combobox'), 'k0');
    await flush();
    const live = screen.getByRole('status');
    expect(live).toHaveAttribute('aria-live', 'polite');
    expect(live).toHaveTextContent('3 results available');
  });

  it('renders and works in Arabic (RTL)', async () => {
    await switchLanguage('ar');
    const user = fakeUser();
    const { onSelect } = setup({ label: 'بحث' });
    const input = screen.getByRole('combobox', { name: 'بحث' });
    await user.type(input, 'k04');
    await flush();
    expect(screen.getByRole('status')).toHaveTextContent('1');
    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledWith('K04.0');
    await act(async () => { await switchLanguage('en'); });
  });

  it('is inert when disabled', () => {
    setup({ disabled: true });
    expect(screen.getByRole('combobox')).toBeDisabled();
  });
});
