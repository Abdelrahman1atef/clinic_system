import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage } from './setup';
import DevSignIn from '../components/DevSignIn';
import * as devApi from '../api/dev';

vi.mock('../api/dev');

/** 027 T104: the development-only one-click sign-in of the console. */
describe('<DevSignIn>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
  });

  it('shows nothing when the server does not offer it', async () => {
    vi.mocked(devApi.peek).mockResolvedValue(null);
    renderPage(<DevSignIn />);
    await waitFor(() => expect(devApi.peek).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Dev sign-in' })).not.toBeInTheDocument();
  });

  it('offers a Dev sign-in button naming the owner, and signs in with one click', async () => {
    vi.mocked(devApi.peek).mockResolvedValue({ name: 'Dev Owner', email: 'owner@console.test' });
    vi.mocked(devApi.signIn).mockResolvedValue({ access_token: 't', expires_in: 900, admin: owner });
    renderPage(<DevSignIn />);
    expect(await screen.findByText('owner@console.test')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Dev sign-in' }));
    await waitFor(() => expect(devApi.signIn).toHaveBeenCalledTimes(1));
  });

  it('works in Arabic', async () => {
    await switchLanguage('ar');
    vi.mocked(devApi.peek).mockResolvedValue({ name: 'Dev Owner', email: 'owner@console.test' });
    renderPage(<DevSignIn />);
    expect(await screen.findByRole('button', { name: 'دخول التطوير' })).toBeInTheDocument();
  });
});

describe('the dev sign-in never ships', () => {
  it('SignIn loads it only behind import.meta.env.DEV, and nothing else imports it', () => {
    const src = path.resolve(__dirname, '..');
    const signIn = fs.readFileSync(path.join(src, 'pages/SignIn.tsx'), 'utf8');
    expect(signIn).toMatch(/import\.meta\.env\.DEV \? lazy\(\(\) => import\('\.\.\/components\/DevSignIn'\)\) : null/);
    const importers: string[] = [];
    const walk = (dir: string) =>
      fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) return walk(full);
        if (/\.(ts|tsx)$/.test(e.name) && !full.includes(`${path.sep}test${path.sep}`) && /DevSignIn|api\/dev'|\.\/dev'/.test(fs.readFileSync(full, 'utf8'))) importers.push(path.relative(src, full).split(path.sep).join('/'));
      });
    walk(src);
    expect(importers.sort()).toEqual(['api/dev.ts', 'components/DevSignIn.tsx', 'pages/SignIn.tsx']);
  });

  it('the build check flags a bundle that contains the dev route', async () => {
    const { findDevLogin } = (await import('../../scripts/check-no-dev-login.mjs')) as { findDevLogin: (root: string) => string[] };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dist-'));
    fs.writeFileSync(path.join(dir, 'a.js'), 'fetch("/api/v1/dev/platform-quick-login")');
    fs.writeFileSync(path.join(dir, 'b.js'), 'console.log("clean")');
    expect(findDevLogin(dir)).toEqual(['a.js: platform-quick-login']);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
