import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Table, TableHead, TableBody, TableRow, TableHeaderCell, TableCell, AvatarCell, TableEmpty, TableCard } from '../../components/ui/Table';
import { StatCard, StatsGrid } from '../../components/ui/StatCard';
import { initialsOf } from '../../components/ui/Avatar';

describe('table primitives', () => {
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
