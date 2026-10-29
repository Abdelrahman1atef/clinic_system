import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { InternalAxiosRequestConfig } from 'axios';
import BranchSwitcher from '../../layout/BranchSwitcher';
import { api, setActiveBranchHeader } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { withActiveBranch } from '../../context/activeBranch';
import type { AuthUser } from '../../api/auth';
import { adminUser } from '../mocks/api';
import { renderPage } from '../render';

const MAIN = '11111111-1111-4111-8111-111111111111';
const NORTH = '22222222-2222-4222-8222-222222222222';
const twoBranches: AuthUser = {
  ...adminUser,
  branch_id: MAIN,
  branches: [
    { id: MAIN, name: 'Main', name_ar: 'الرئيسي', is_main: true },
    { id: NORTH, name: 'North', name_ar: 'الشمال', is_main: false },
  ],
};

/** The branch header the next API request carries. */
const sentBranch = async (): Promise<string | null> => {
  let seen: string | null = null;
  await api.get('/probe', {
    adapter: async (config: InternalAxiosRequestConfig) => {
      seen = (config.headers.get('X-Branch-Id') as string | undefined) ?? null;
      return { data: { success: true, data: null, message: '' }, status: 200, statusText: 'OK', headers: {}, config };
    },
  });
  return seen;
};

function ActiveBranch() {
  return <output aria-label="active branch">{useAuth().user?.branch_id}</output>;
}

/** 047 (MVP v1.45 §6 rule 35): the header's branch switcher, for someone who works in more than one branch. */
describe('<BranchSwitcher>', () => {
  beforeEach(() => {
    localStorage.clear();
    setActiveBranchHeader(null);
  });
  afterEach(() => setActiveBranchHeader(null));

  it('is not shown to someone who works in one branch', () => {
    const oneBranch: AuthUser = { ...adminUser, branches: [{ id: MAIN, name: 'Main', name_ar: null, is_main: true }] };
    renderPage(<BranchSwitcher />, { user: oneBranch as typeof adminUser });
    expect(screen.queryByRole('combobox', { name: 'Branch' })).toBeNull();
  });

  it('switches the active branch: the app follows it, every request names it, and this browser remembers it', async () => {
    const user = userEvent.setup();
    renderPage(
      <>
        <BranchSwitcher />
        <ActiveBranch />
      </>,
      { user: twoBranches as typeof adminUser }
    );
    expect(await sentBranch()).toBeNull();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Branch' }), NORTH);
    expect(screen.getByLabelText('active branch')).toHaveTextContent(NORTH);
    expect(await sentBranch()).toBe(NORTH);
    // The next session in this browser starts in the north branch; the default stays the account's.
    const restored = withActiveBranch(twoBranches);
    expect(restored).toMatchObject({ branch_id: NORTH, default_branch_id: MAIN });
    // Back to the default: nothing extra is sent (the API uses the default).
    await user.selectOptions(screen.getByRole('combobox', { name: 'Branch' }), MAIN);
    expect(await sentBranch()).toBeNull();
  });

  it('falls back to the default branch when the remembered one is no longer the member\'s', () => {
    localStorage.setItem(`clinic.active_branch:${twoBranches.id}`, '33333333-3333-4333-8333-333333333333');
    expect(withActiveBranch(twoBranches)).toMatchObject({ branch_id: MAIN, default_branch_id: MAIN });
  });
});
