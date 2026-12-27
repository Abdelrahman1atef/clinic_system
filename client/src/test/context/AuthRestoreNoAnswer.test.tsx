import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { ProtectedRoute } from '../../App';
import { api } from '../../api/client';
import { __resetConnectionForTests, getConnectionSnapshot } from '../../api/connection';
import { AuthProvider, RESTORE_NOTICE_MS } from '../../context/AuthContext';
import i18n from '../../i18n';
import { adminUser } from '../mocks/api';

/**
 * Issue #955: the request every signed-in reload waits for, when the API accepts it and says nothing. That is not an error, so nothing in the
 * client's retry layer runs, and the page used to show its skeleton for ever. Only the network is replaced here: the refresh, the interceptors,
 * the provider and the route guard are the real ones.
 */
const realAdapter = api.defaults.adapter;
let answer: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  __resetConnectionForTests();
  api.defaults.adapter = (config: InternalAxiosRequestConfig) =>
    new Promise<AxiosResponse>((resolve) => {
      answer = () => resolve({
        config, status: 200, statusText: 'OK', headers: {},
        data: { status: 'success', message: '', data: { token: 'access', expires_in: 900, user: adminUser, support: null } },
      } as AxiosResponse);
    });
});

afterEach(() => {
  vi.useRealTimers();
  api.defaults.adapter = realAdapter;
  __resetConnectionForTests();
});

const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const notice = () => screen.queryByText(i18n.t('connection.restarting'));
const open = async () => {
  render(
    <MemoryRouter>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<ProtectedRoute><p>the page</p></ProtectedRoute>} />
          <Route path="/login" element={<p>the sign-in page</p>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
  await pass(0);
};

describe('the session restore when the API says nothing (#955)', () => {
  it('says so above the skeleton, and keeps waiting instead of signing the person out', async () => {
    await open();
    await pass(RESTORE_NOTICE_MS - 1);
    expect(notice()).toBeNull();
    await pass(1);
    expect(notice()).toBeInTheDocument();
    await pass(60_000);
    expect(notice()).toBeInTheDocument();
    expect(screen.queryByText('the sign-in page')).toBeNull();
  });

  it('opens the page when the answer comes late, and takes the notice back', async () => {
    await open();
    await pass(RESTORE_NOTICE_MS);
    expect(notice()).toBeInTheDocument();
    answer();
    await pass(0);
    expect(screen.getByText('the page')).toBeInTheDocument();
    expect(getConnectionSnapshot().service).toBe('ok');
  });

  it('says nothing when the answer comes in time', async () => {
    await open();
    answer();
    await pass(RESTORE_NOTICE_MS * 2);
    expect(screen.getByText('the page')).toBeInTheDocument();
    expect(getConnectionSnapshot().service).toBe('ok');
  });
});
