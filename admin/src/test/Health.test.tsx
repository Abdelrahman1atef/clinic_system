import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage } from './setup';
import Health from '../pages/Health';
import * as api from '../api/operations';
import type { HealthData } from '../api/operations';
import type { PlatformAdmin } from '../api/auth';

vi.mock('../api/operations');

const data = (over: Partial<HealthData> = {}): HealthData => ({
  checked_at: '2026-10-12T08:00:00Z',
  parts: { database: true, redis: true, storage: true },
  queues: { messages: { waiting: 2, active: 1, delayed: 0, failed: 3 }, audit: { waiting: 0, active: 0, delayed: 0, failed: 0 } },
  webhook_errors: [{ at: '2026-10-12T07:00:00Z', reason: 'unknown_number', phone_number_id: 'PN-1' }],
  failed_messages: [{ organization_id: 'org-1', name: 'Al Noor', failed: 4 }],
  errors_last_hour: 2,
  ...over,
});

/** 027 T095 (FR-032, §25 P27): the failing part is named, failed jobs retry in one click, the role decides. */
describe('<Health>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(api.health).mockResolvedValue(data());
  });

  it('shows queues, failed messages per clinic and webhook problems', async () => {
    renderPage(<Health />);
    expect(await screen.findByText('Everything is ready.')).toBeInTheDocument();
    expect(within(screen.getByTestId('queue-messages')).getByText('3')).toBeInTheDocument();
    expect(screen.getByText('Al Noor')).toBeInTheDocument();
    expect(screen.getByText('PN-1')).toBeInTheDocument();
  });

  it('names the failing part', async () => {
    vi.mocked(api.health).mockResolvedValue(data({ parts: { database: true, redis: false, storage: true } }));
    renderPage(<Health />);
    expect(await screen.findByText('Not ready: Redis')).toBeInTheDocument();
    expect(within(screen.getByTestId('part-redis')).getByText('Down')).toBeInTheDocument();
  });

  it('retries failed jobs in one click and reloads', async () => {
    vi.mocked(api.retryFailed).mockResolvedValue({ queue: 'messages', retried: 3 });
    renderPage(<Health />);
    await userEvent.click(await within(await screen.findByTestId('queue-messages')).findByRole('button', { name: 'Retry failed' }));
    await waitFor(() => expect(api.retryFailed).toHaveBeenCalledWith('messages'));
    await waitFor(() => expect(api.health).toHaveBeenCalledTimes(2));
    expect(within(screen.getByTestId('queue-audit')).queryByRole('button')).not.toBeInTheDocument();
  });

  it('hides the retry button from a role without queues:retry', async () => {
    const viewer: PlatformAdmin = { ...owner, role: 'platform_viewer' };
    renderPage(<Health />, { admin: viewer });
    await screen.findByTestId('queue-messages');
    expect(screen.queryByRole('button', { name: 'Retry failed' })).not.toBeInTheDocument();
  });

  it('works in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<Health />);
    expect(await screen.findByText('كل شيء جاهز.')).toBeInTheDocument();
  });
});
