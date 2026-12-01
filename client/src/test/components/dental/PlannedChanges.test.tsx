import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { PlannedToothItem } from '../../../api/dental';
import { PlannedChanges } from '../../../components/dental/PlannedChanges';
import { switchLanguage } from '../../setup';
import { adultTeeth, conditionFor, workFor } from './fixtures';

const planned = (dental_kind: PlannedToothItem['dental_kind'], plan_number = 'TP-00001', name = 'Item'): PlannedToothItem => ({
  id: `p-${dental_kind}-${plan_number}`, plan_id: plan_number, plan_number, name, dental_kind, surfaces: [], status: 'planned', scheduled_date: null,
});

const rowOf = (label: string) => screen.getByRole('row', { name: new RegExp(`^\\d+ ${label}\\b`) });
const cellsOf = (label: string) => within(rowOf(label)).getAllByRole('cell').slice(1).map((cell) => cell.textContent);

/**
 * 021 US8 (FR-056, MVP v1.16 §10 rule 22, research R17): per tooth with open planned work, the state now and the state
 * once the open plans are done — display only.
 */
describe('<PlannedChanges>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  const teeth = () =>
    adultTeeth({
      3: { conditions: [conditionFor({ id: 'c3' })], procedures: [workFor('filling', ['O'])], planned: [planned('crown')] },
      19: { planned: [planned('extraction', 'TP-00002')] },
      30: { status: 'missing', planned: [planned('implant'), planned('crown', 'TP-00002')] },
      8: { planned: [planned(null, 'TP-00003', 'Whitening')] },
    });

  it('lists each tooth with planned work: now, after the plans, and the plans', () => {
    render(<PlannedChanges teeth={teeth()} labelMode="universal" />);
    expect(screen.getByRole('heading', { name: 'Planned changes' })).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(5); // header + four teeth

    expect(cellsOf('3')).toEqual(['3', 'Present · Filling', 'Present · Filling, Crown', 'TP-00001']);
    expect(cellsOf('19')).toEqual(['19', 'Present', 'Missing', 'TP-00002']);
    expect(cellsOf('30')).toEqual(['30', 'Missing', 'Implant · Crown', 'TP-00001, TP-00002']);
    // Work without a kind is named as planned.
    expect(cellsOf('8')).toEqual(['8', 'Present', 'Present · Whitening', 'TP-00003']);
  });

  it('lists the teeth in the chart’s reading order and in its notation', () => {
    render(<PlannedChanges teeth={teeth()} labelMode="fdi" />);
    const firstCells = screen.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[1].textContent);
    // Upper 16 (3) and 11 (8), then the lower band from the patient's right: 46 (30), 36 (19).
    expect(firstCells).toEqual(['16', '11', '46', '36']);
  });

  it('shows nothing when no tooth has planned work', () => {
    const { container } = render(<PlannedChanges teeth={adultTeeth()} labelMode="universal" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    render(<PlannedChanges teeth={teeth()} labelMode="universal" />);
    expect(screen.getByRole('heading', { name: 'التغييرات المخططة' })).toBeInTheDocument();
    expect(cellsOf('19')).toEqual(['19', 'موجود', 'مفقود', 'TP-00002']);
  });
});
