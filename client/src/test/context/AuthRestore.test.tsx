import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AuthProvider, useAuth } from '../../context/AuthContext';
import * as authApi from '../../api/auth';
import { adminUser } from '../mocks/api';

vi.mock('../../api/auth');

/** 026 (R5): the bootstrap restore — `restoring` while the cookie refresh is in flight, then signed-in/signed-out. */
describe('AuthProvider — session restore (R5)', () => {
  beforeEach(() => {
    vi.mocked(authApi.refresh).mockReset();
    vi.mocked(authApi.logout).mockReset().mockResolvedValue();
  });

  const Probe = () => {
    const { status, user } = useAuth();
    return <p>status: {status} {user?.email ?? ''}</p>;
  };

  it('starts in restoring, then moves to signed-in when the cookie refresh succeeds', async () => {
    let resolveRefresh: (value: { user: typeof adminUser; support: null }) => void;
    vi.mocked(authApi.refresh).mockImplementation(
      () => new Promise((resolve) => { resolveRefresh = resolve; })
    );
    render(<AuthProvider><Probe /></AuthProvider>);
    expect(screen.getByText(/status: restoring/)).toBeInTheDocument();
    resolveRefresh!({ user: adminUser, support: null });
    expect(await screen.findByText(`status: signed-in ${adminUser.email}`)).toBeInTheDocument();
  });

  it('moves to signed-out when the cookie refresh fails (no session)', async () => {
    vi.mocked(authApi.refresh).mockRejectedValue(new Error('no cookie'));
    render(<AuthProvider><Probe /></AuthProvider>);
    expect(screen.getByText(/status: restoring/)).toBeInTheDocument();
    expect(await screen.findByText('status: signed-out')).toBeInTheDocument();
  });

  it('the bootstrap seam starts synchronously signed-in without calling authApi.refresh', () => {
    render(<AuthProvider bootstrap={{ user: adminUser, support: null }}><Probe /></AuthProvider>);
    expect(screen.getByText(`status: signed-in ${adminUser.email}`)).toBeInTheDocument();
    expect(authApi.refresh).not.toHaveBeenCalled();
  });

  it('the bootstrap seam starts synchronously signed-out with null', () => {
    render(<AuthProvider bootstrap={null}><Probe /></AuthProvider>);
    expect(screen.getByText('status: signed-out')).toBeInTheDocument();
    expect(authApi.refresh).not.toHaveBeenCalled();
  });
});
