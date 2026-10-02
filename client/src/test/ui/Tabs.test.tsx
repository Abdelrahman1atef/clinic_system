import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Tabs, TabPanel, type TabItem } from '../../components/ui';

const items: TabItem[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'visits', label: 'Visits', count: 3 },
  { id: 'chart', label: 'Chart', disabled: true },
  { id: 'plans', label: 'Plans' },
];

const mounted = vi.fn();
const Content = ({ name }: { name: string }) => {
  useState(() => mounted(name));
  return <p>{name} content</p>;
};

const Harness = ({ initial = 'overview', onChange }: { initial?: string; onChange?: (id: string) => void }) => {
  const [value, setValue] = useState(initial);
  return (
    <>
      <Tabs
        id="hub"
        label="Patient sections"
        items={items}
        value={value}
        onChange={(id) => {
          setValue(id);
          onChange?.(id);
        }}
      />
      {items.map((item) => (
        <TabPanel key={item.id} tabsId="hub" id={item.id} active={value === item.id}>
          <Content name={item.label} />
        </TabPanel>
      ))}
    </>
  );
};

const tab = (name: RegExp | string) => screen.getByRole('tab', { name });

/** 021 research R3, ui contract §1. */
describe('<Tabs>', () => {
  it('is a labelled tablist of tabs, each controlling its panel', () => {
    render(<Harness />);
    const list = screen.getByRole('tablist', { name: 'Patient sections' });
    expect(within(list).getAllByRole('tab')).toHaveLength(4);
    expect(tab('Overview')).toHaveAttribute('aria-selected', 'true');
    expect(tab(/Visits/)).toHaveAttribute('aria-selected', 'false');

    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveTextContent('Overview content');
    expect(tab('Overview')).toHaveAttribute('aria-controls', panel.id);
    expect(panel).toHaveAttribute('aria-labelledby', tab('Overview').id);
    for (const t of screen.getAllByRole('tab')) {
      expect(document.getElementById(t.getAttribute('aria-controls')!)).not.toBeNull();
    }
  });

  // Smoke walk 1: `overflow-x: auto` alone computes `overflow-y: auto`, and a tab pulled 1 px over the list's border
  // (`-mb-px`) made the strip 1 px taller than its box — a stray vertical scrollbar.
  it('scrolls sideways only: never a vertical scrollbar, and no tab overflows the strip', () => {
    render(<Harness />);
    const list = screen.getByRole('tablist', { name: 'Patient sections' });
    expect(list.className).toMatch(/\boverflow-x-auto\b/);
    expect(list.className).toMatch(/\boverflow-y-hidden\b/);
    for (const t of screen.getAllByRole('tab')) expect(t.className).not.toMatch(/(^|\s)-m[by]-/);
  });

  it('keeps one tab stop — the selected tab (roving tabindex)', () => {
    render(<Harness initial="visits" />);
    expect(screen.getAllByRole('tab').map((t) => t.tabIndex)).toEqual([-1, 0, -1, -1]);
  });

  it('selects on click and shows that panel', async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await userEvent.click(tab('Plans'));
    expect(onChange).toHaveBeenCalledWith('plans');
    expect(tab('Plans')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Plans content');
  });

  it('moves and selects with the arrow keys, skipping a disabled tab and wrapping', async () => {
    const onChange = vi.fn();
    render(<Harness initial="visits" onChange={onChange} />);
    tab(/Visits/).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('plans'); // Chart is disabled
    expect(tab('Plans')).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('overview');
    await userEvent.keyboard('{ArrowLeft}');
    expect(onChange).toHaveBeenLastCalledWith('plans');
    expect(tab('Plans')).toHaveFocus();
  });

  it('mirrors the arrow keys under dir="rtl"', async () => {
    const onChange = vi.fn();
    render(
      <div dir="rtl">
        <Harness onChange={onChange} />
      </div>
    );
    tab('Overview').focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(onChange).toHaveBeenLastCalledWith('visits');
    await userEvent.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('overview');
  });

  it('jumps with Home and End', async () => {
    const onChange = vi.fn();
    render(<Harness initial="visits" onChange={onChange} />);
    tab(/Visits/).focus();
    await userEvent.keyboard('{End}');
    expect(onChange).toHaveBeenLastCalledWith('plans');
    await userEvent.keyboard('{Home}');
    expect(onChange).toHaveBeenLastCalledWith('overview');
    expect(tab('Overview')).toHaveFocus();
  });

  it('shows a count badge inside the tab', () => {
    render(<Harness />);
    expect(within(tab(/Visits/)).getByText('3')).toBeInTheDocument();
    expect(tab('Overview').querySelector('[data-count]')).toBeNull();
  });

  it('never selects a disabled tab', async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    expect(tab('Chart')).toBeDisabled();
    await userEvent.click(tab('Chart'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('mounts a panel on its first activation and keeps it mounted, hidden, afterwards', async () => {
    mounted.mockClear();
    render(<Harness />);
    expect(mounted.mock.calls.map((c) => c[0])).toEqual(['Overview']);
    await userEvent.click(tab('Plans'));
    await userEvent.click(tab('Overview'));
    await userEvent.click(tab('Plans'));
    expect(mounted.mock.calls.map((c) => c[0])).toEqual(['Overview', 'Plans']);
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1);
    expect(screen.getByText('Overview content').closest('[role="tabpanel"]')).toHaveAttribute('hidden');
  });
});
