import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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
