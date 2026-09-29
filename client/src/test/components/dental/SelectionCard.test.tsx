import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SelectionCard from '../../../components/dental/SelectionCard';
import { toothFor } from './fixtures';
import * as usePermissionsModule from '../../../hooks/usePermissions';

vi.mock('../../../hooks/usePermissions');

const withPermissions = (grants: string[]) => {
  vi.mocked(usePermissionsModule.usePermissions).mockReturnValue({
    can: (resource: string, action: string) => grants.includes(`${resource}:${action}`),
    roles: [],
  } as unknown as ReturnType<typeof usePermissionsModule.usePermissions>);
};

const teeth = [toothFor(2), toothFor(3)];

/** 011 US7 (T064) — the *Plan procedure* action on the selection card. */
describe('<SelectionCard> — Plan procedure action', () => {
  it('is hidden without allowPlan (encounter modal)', () => {
    withPermissions(['treatment_plans:write']);
    render(<SelectionCard teeth={teeth} labelMode="universal" canWrite onAddCondition={() => {}} onClear={() => {}} allowPlan={false} />);
    expect(screen.queryByText('Plan procedure')).not.toBeInTheDocument();
  });

  it('is hidden without treatment_plans:write even when allowPlan is true', () => {
    withPermissions([]);
    render(<SelectionCard teeth={teeth} labelMode="universal" canWrite onAddCondition={() => {}} onClear={() => {}} allowPlan />);
    expect(screen.queryByText('Plan procedure')).not.toBeInTheDocument();
  });

  it('is shown on the profile for a writer', () => {
    withPermissions(['treatment_plans:write']);
    const onPlanProcedure = vi.fn();
    render(<SelectionCard teeth={teeth} labelMode="universal" canWrite onAddCondition={() => {}} onClear={() => {}} allowPlan onPlanProcedure={onPlanProcedure} />);
    expect(screen.getByText('Plan procedure')).toBeInTheDocument();
  });
});

/** 015 R12 (S010-2b) — *Set status* for every selected tooth. */
describe('<SelectionCard> — Set status', () => {
  it('offers the five statuses with none preselected and reports the choice', async () => {
    withPermissions([]);
    const onSetStatus = vi.fn();
    render(<SelectionCard teeth={teeth} labelMode="universal" canWrite onAddCondition={() => {}} onClear={() => {}} onSetStatus={onSetStatus} />);
    const group = screen.getByRole('radiogroup', { name: 'Set status' });
    expect(screen.getAllByRole('radio')).toHaveLength(5);
    expect(screen.getAllByRole('radio').every((radio) => radio.getAttribute('aria-checked') === 'false')).toBe(true);
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Missing' }));
    expect(onSetStatus).toHaveBeenCalledWith('missing');
    expect(group).toBeInTheDocument();
  });

  it('is disabled while saving', () => {
    withPermissions([]);
    render(<SelectionCard teeth={teeth} labelMode="universal" canWrite onAddCondition={() => {}} onClear={() => {}} onSetStatus={() => {}} settingStatus />);
    expect(screen.getAllByRole('radio').every((radio) => radio.hasAttribute('disabled') || radio.getAttribute('aria-disabled') === 'true')).toBe(true);
  });

  it('is hidden without write access', () => {
    withPermissions([]);
    render(<SelectionCard teeth={teeth} labelMode="universal" canWrite={false} onAddCondition={() => {}} onClear={() => {}} onSetStatus={() => {}} />);
    expect(screen.queryByText('Set status')).not.toBeInTheDocument();
  });
});
