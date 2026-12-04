import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Table, TableHead, TableBody, TableRow, TableHeaderCell, TableCell, AvatarCell, TableEmpty, TableCard } from '../src/Table';
import { RecordListItem } from '../src/Table';
import { StatCard, StatsGrid } from '../src/StatCard';
import { initialsOf } from '../src/Avatar';

describe('table primitives', () => {
  it('keeps column labels sticky above a vertically scrolling table', () => {
    render(
      <Table scrollContainerClassName="h-64 overflow-auto">
        <TableHead>
          <TableRow><TableHeaderCell>Name</TableHeaderCell></TableRow>
        </TableHead>
        <TableBody><TableRow><TableCell>Sara</TableCell></TableRow></TableBody>
      </Table>,
    );
    expect(screen.getByRole('table').parentElement).toHaveClass('h-64', 'overflow-auto');
    expect(screen.getAllByRole('rowgroup')[0].className).not.toContain('sticky');
    expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveClass('sticky', 'top-0', 'bg-table-header');
  });

  it('renders a table card with a title bar, rows and an avatar cell', () => {
    render(
      <TableCard title="Patients" actions={<span>act</span>} footer={<span>foot</span>}>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>Name</TableHeaderCell>
              <TableHeaderCell align="end">Actions</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            <TableRow>
              <TableCell>
                <AvatarCell name="Sara Ali" sub="+966500000001" />
              </TableCell>
              <TableCell align="end">…</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </TableCard>
    );
    expect(screen.getByRole('heading', { name: 'Patients' })).toBeInTheDocument();
    expect(screen.getByText('act')).toBeInTheDocument();
    expect(screen.getByText('foot')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Sara Ali' })).toHaveTextContent('SA');
    expect(screen.getByText('+966500000001')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Actions' }).className).toContain('text-end');
  });

  it('numbers visible records across pages and expands full-width status rows', () => {
    render(
      <Table rowOffset={20}>
        <TableHead><TableRow><TableHeaderCell>Name</TableHeaderCell></TableRow></TableHead>
        <TableBody>
          <TableRow><TableCell colSpan={1}>Loading</TableCell></TableRow>
          <>
            <TableRow><TableCell>Sara</TableCell></TableRow>
            <TableRow><TableCell>Ali</TableCell></TableRow>
          </>
          <TableEmpty message="Empty" colSpan={1} />
        </TableBody>
      </Table>,
    );
    expect(screen.getByRole('columnheader', { name: '#' })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: '21 Sara' })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: '22 Ali' })).toBeInTheDocument();
    expect(screen.getByText('Loading')).toHaveAttribute('colspan', '2');
    expect(screen.getByText('Empty').closest('td')).toHaveAttribute('colspan', '2');
  });

  it('opens marked details from a plain cell and preserves keyboard and independent controls', async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    const print = vi.fn();
    render(
      <Table><TableBody>
        <TableRow openOnClick>
          <TableCell>Invoice 25</TableCell>
          <TableCell>
            <a href="/invoices/25" data-row-details onClick={(event) => { event.preventDefault(); open(); }}>Details</a>
            <button type="button" onClick={print}><span>Print</span></button>
            <input type="checkbox" aria-label="Select invoice" />
          </TableCell>
        </TableRow>
        <TableRow><TableCell>Grand total</TableCell></TableRow>
      </TableBody></Table>,
    );
    await user.tab();
    expect(screen.getByRole('link', { name: 'Details' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(open).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('cell', { name: 'Invoice 25' }));
    expect(open).toHaveBeenCalledTimes(2);
    await user.click(screen.getByText('Print'));
    expect(print).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('checkbox', { name: 'Select invoice' }));
    expect(screen.getByRole('checkbox')).toBeChecked();
    await user.click(screen.getByRole('cell', { name: 'Grand total' }));
    expect(open).toHaveBeenCalledTimes(2);
  });
  it('spans the empty row across all columns', () => {
    render(
      <table>
        <tbody>
          <TableEmpty message="Nothing" colSpan={5} />
        </tbody>
      </table>
    );
    expect(screen.getByText('Nothing').closest('td')).toHaveAttribute('colspan', '5');
  });

  it('opens details from a list summary and ignores a disabled detail button', async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    render(
      <ul>
        <RecordListItem>
          <span>Patient summary</span>
          <button type="button" data-row-details onClick={open}>Details</button>
        </RecordListItem>
        <RecordListItem>
          <span>Unavailable summary</span>
          <button type="button" data-row-details disabled onClick={open}>Unavailable details</button>
        </RecordListItem>
      </ul>,
    );
    await user.click(screen.getByText('Patient summary'));
    await user.click(screen.getByText('Unavailable summary'));
    expect(open).toHaveBeenCalledOnce();
  });

  it('derives initials from the first two words', () => {
    expect(initialsOf('Sara Ali')).toBe('SA');
    expect(initialsOf('Admin')).toBe('A');
    expect(initialsOf('  first middle last ')).toBe('FM');
    expect(initialsOf('')).toBe('');
  });
});

describe('<StatCard>', () => {
  it('renders a left-to-right tabular value with label and hint', () => {
    render(
      <StatsGrid>
        <StatCard label="Today" value={12} hint="soon" />
      </StatsGrid>
    );
    const value = screen.getByText('12');
    expect(value).toHaveAttribute('dir', 'ltr');
    expect(value.className).toContain('tabular-nums');
    expect(screen.getByText('Today')).toBeInTheDocument();
    expect(screen.getByText('soon')).toBeInTheDocument();
  });
});
