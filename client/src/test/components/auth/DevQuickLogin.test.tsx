import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import Login from '../../../pages/Login';
import DevQuickLogin, { SEARCH_THRESHOLD } from '../../../components/auth/DevQuickLogin';
import * as authApi from '../../../api/auth';
import type { QuickLoginUser } from '../../../api/auth';
import { renderAnonymous } from '../../render';
import { doctorUser, makeApiError } from '../../mocks/api';
import { switchLanguage, t } from '../../setup';

vi.mock('../../../api/auth');
vi.mock('../../../api/public', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/public')>()), tenantHost: vi.fn(async () => ({ main: true })) }));

type Organization = QuickLoginUser['organization'];

const smile: Organization = { id: 'org1', name: 'Smile Clinic', name_ar: 'عيادة الابتسامة' };
const other: Organization = { id: 'org2', name: 'Other Clinic', name_ar: null };
const main: QuickLoginUser['branch'] = { id: 'br1', name: 'Main', name_ar: null };

const person = (id: string, first: string, last: string, roles: string[], organization: Organization = smile): QuickLoginUser => ({
  id,
  email: `${first.toLowerCase()}@clinic.test`,
  first_name: first,
  last_name: last,
  first_name_ar: null,
  last_name_ar: null,
  roles,
  organization,
  branch: main,
});

/** In the server's order: organisation → role → name. */
const USERS: QuickLoginUser[] = [
  { ...person('u-owner', 'Admin', 'Owner', ['owner']), first_name_ar: 'مدير', last_name_ar: 'المالك' },
  person('u-doc', 'Dina', 'Doctor', ['doctor']),
  person('u-rec', 'Rana', 'Reception', ['receptionist'], other),
];

const renderLoginFlow = () =>
  renderAnonymous(
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/dashboard" element={<p>dash</p>} />
    </Routes>,
    '/login'
  );

describe('<DevQuickLogin> (development only)', () => {
  beforeEach(() => {
    vi.mocked(authApi.quickLoginUsers).mockReset();
    vi.mocked(authApi.quickLogin).mockReset();
  });

  it('lists the active users under the login form, grouped by organisation then role', async () => {
    vi.mocked(authApi.quickLoginUsers).mockResolvedValue(USERS);
    renderLoginFlow();

    expect(await screen.findByRole('heading', { name: t('dev_login.title') })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Smile Clinic' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Other Clinic' })).toBeInTheDocument();

    const doctors = screen.getByRole('group', { name: 'Smile Clinic: Doctor' });
    const dina = within(doctors).getByRole('button', { name: /Dina Doctor/ });
    expect(dina).toHaveTextContent('dina@clinic.test');
    expect(dina).toHaveTextContent('Doctor');
    expect(within(screen.getByRole('group', { name: 'Smile Clinic: Owner' })).getByRole('button', { name: /Admin Owner/ })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Other Clinic: Receptionist' })).getByRole('button', { name: /Rana Reception/ })).toBeInTheDocument();
    // Few users: no search box.
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    // The typed sign-in is still there.
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('signs in with one click and lands on the dashboard, like a typed sign-in', async () => {
    vi.mocked(authApi.quickLoginUsers).mockResolvedValue(USERS);
    vi.mocked(authApi.quickLogin).mockResolvedValue({ user: doctorUser, support: null });
    renderLoginFlow();

    await userEvent.click(await screen.findByRole('button', { name: /Dina Doctor/ }));

    expect(authApi.quickLogin).toHaveBeenCalledWith('u-doc');
    expect(authApi.login).not.toHaveBeenCalled();
    expect(await screen.findByText('dash')).toBeInTheDocument();
    // 026 (D2): no session token ever reaches page storage.
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('refresh_token')).toBeNull();
    expect(localStorage.getItem('user')).toBeNull();
  });

  it('shows the server message when the sign-in is refused and stays on the page', async () => {
    vi.mocked(authApi.quickLoginUsers).mockResolvedValue(USERS);
    vi.mocked(authApi.quickLogin).mockRejectedValue(makeApiError(403, 'User account is not active'));
    renderLoginFlow();

    await userEvent.click(await screen.findByRole('button', { name: /Rana Reception/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent('User account is not active');
    expect(screen.queryByText('dash')).not.toBeInTheDocument();
    expect(localStorage.getItem('token')).toBeNull();
    expect(screen.getByRole('button', { name: /Rana Reception/ })).toBeEnabled();
  });

  it('renders nothing when the server does not offer quick sign-in (flag off: 404)', async () => {
    vi.mocked(authApi.quickLoginUsers).mockRejectedValue(makeApiError(404, 'The requested route does not exist'));
    renderAnonymous(<DevQuickLogin />);
    await waitFor(() => expect(authApi.quickLoginUsers).toHaveBeenCalledTimes(1));
    await act(async () => {});

    expect(screen.queryByText(t('dev_login.title'))).not.toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('leaves the login page as it was when the list fails', async () => {
    vi.mocked(authApi.quickLoginUsers).mockRejectedValue(makeApiError(0, 'Network error'));
    renderLoginFlow();
    await waitFor(() => expect(authApi.quickLoginUsers).toHaveBeenCalledTimes(1));
    await act(async () => {});

    expect(screen.queryByText(t('dev_login.title'))).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it(`filters with a search box once there are more than ${SEARCH_THRESHOLD} users`, async () => {
    const many = Array.from({ length: SEARCH_THRESHOLD }, (_, i) => person(`u-${i}`, `Staff${i}`, 'Member', ['assistant']));
    vi.mocked(authApi.quickLoginUsers).mockResolvedValue([...USERS, ...many]);
    renderAnonymous(<DevQuickLogin />);

    const search = await screen.findByRole('searchbox', { name: t('dev_login.search') });
    await userEvent.type(search, 'reception');
    expect(screen.getByRole('button', { name: /Rana Reception/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Dina Doctor/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Staff3 Member/ })).not.toBeInTheDocument();

    await userEvent.clear(search);
    await userEvent.type(search, 'nobody-here');
    expect(screen.getByText(t('dev_login.no_match'))).toBeInTheDocument();
  });

  it('reads names and organisations in Arabic in the Arabic interface', async () => {
    await switchLanguage('ar');
    vi.mocked(authApi.quickLoginUsers).mockResolvedValue(USERS);
    renderAnonymous(<DevQuickLogin />);

    expect(await screen.findByRole('heading', { name: 'عيادة الابتسامة' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /مدير المالك/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: t('dev_login.title') })).toHaveTextContent('دخول سريع');
  });
});
