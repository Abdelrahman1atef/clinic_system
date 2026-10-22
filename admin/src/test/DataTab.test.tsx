import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage } from './setup';
import DataTab from '../components/tenant/DataTab';
import RestoreDrillsCard from '../components/RestoreDrillsCard';
import * as api from '../api/lifecycle';
import type { TenantData } from '../api/lifecycle';

vi.mock('../api/lifecycle');

const viewer = { ...owner, id: 'a-2', role: 'platform_viewer' as const };

const base = (over: Partial<TenantData> = {}): TenantData => ({
  slug: 'smile',
  status: 'cancelled',
  deleted_at: null,
  retention_ends_at: '2027-01-18T00:00:00.000Z',
  can_schedule_deletion: true,
  deletion: null,
  deletion_history: [],
  exports: [{ id: 'e1', status: 'ready', progress: 100, size_bytes: 1024, requested_by: 'owner', created_at: '2026-10-20T09:00:00.000Z', ready_at: null, expires_at: null, removed_at: null, download_count: 1, last_downloaded_at: null, error: null }],
  domains: [{ id: 'd1', host: 'app.smile.sa', status: 'active', verified_at: null, last_checked_at: null, check_failures: 0, disabled_reason: null, created_at: '2026-10-01T00:00:00.000Z' }],
  data_requests: { open: 2, overdue: 1 },
  ...over,
});

/** 034 (T011/T013/T019/T020; MVP v1.30 §25 L2, L5–L7, L17, L19): the console's *Data* tab and the restore drills. */
describe('<DataTab>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(api.tenantData).mockResolvedValue(base());
  });

  it('shows exports without a download, domains and data-request counts', async () => {
    renderPage(<DataTab tenantId="t1" />);
    expect(await screen.findByText('An Owner')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /download/i })).toBeNull();
    expect(screen.getByText('app.smile.sa')).toBeInTheDocument();
    expect(screen.getByText('2 open, 1 overdue')).toBeInTheDocument();
  });

  it('sends the reason given for an export for the Owners', async () => {
    vi.mocked(api.requestExport).mockResolvedValue({} as never);
    renderPage(<DataTab tenantId="t1" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Export for the Owners' }));
    await userEvent.type(screen.getByRole('textbox'), 'Owner asked by phone');
    await userEvent.click(screen.getAllByRole('button', { name: 'Export for the Owners' }).at(-1)!);
    await waitFor(() => expect(api.requestExport).toHaveBeenCalledWith('t1', 'Owner asked by phone'));
  });

  it('schedules a deletion no earlier than the end of the retention period, with a reason', async () => {
    vi.mocked(api.scheduleDeletion).mockResolvedValue({} as never);
    renderPage(<DataTab tenantId="t1" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Schedule deletion' }));
    expect(screen.getByLabelText('Deletion day')).toHaveValue('2027-01-18');
    await userEvent.type(screen.getByRole('textbox'), 'Contract ended');
    const confirm = screen.getAllByRole('button', { name: 'Schedule deletion' }).at(-1)!;
    await userEvent.click(confirm);
    await waitFor(() => expect(api.scheduleDeletion).toHaveBeenCalledWith('t1', { scheduled_for: '2027-01-18', reason: 'Contract ended' }));
  });

  it('shows a scheduled deletion and cancels it', async () => {
    vi.mocked(api.tenantData).mockResolvedValue(
      base({
        can_schedule_deletion: false,
        deletion: { id: 'x', status: 'scheduled', scheduled_for: '2027-01-20', retention_ends_at: '2027-01-18T00:00:00Z', scheduled_reason: 'Contract ended', owner_confirmed_at: null, owner_copy: null, cancelled_at: null, cancelled_reason: null, step: null, result_counts: null, started_at: null, completed_at: null, created_at: '2026-10-20T00:00:00Z' },
      })
    );
    vi.mocked(api.cancelDeletion).mockResolvedValue({} as never);
    renderPage(<DataTab tenantId="t1" />);
    expect(await screen.findByText(/Not confirmed yet/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel deletion' }));
    await userEvent.type(screen.getByRole('textbox'), 'Owner asked');
    await userEvent.click(screen.getAllByRole('button', { name: 'Cancel deletion' }).at(-1)!);
    await waitFor(() => expect(api.cancelDeletion).toHaveBeenCalledWith('t1', 'Owner asked'));
  });

  it('hides every action from a viewer', async () => {
    renderPage(<DataTab tenantId="t1" />, { admin: viewer });
    await screen.findByText('An Owner');
    expect(screen.queryByRole('button', { name: 'Schedule deletion' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Export for the Owners' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Disable' })).toBeNull();
  });

  it('speaks Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<DataTab tenantId="t1" />);
    expect(await screen.findByText('الحذف')).toBeInTheDocument();
  });
});

describe('<RestoreDrillsCard>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
  });

  it('warns when no drill passed and records one', async () => {
    vi.mocked(api.restoreDrills).mockResolvedValue({ drills: [], last_passed_on: null, overdue: true, warning_days: 90 });
    vi.mocked(api.recordDrill).mockResolvedValue({} as never);
    renderPage(<RestoreDrillsCard />);
    expect(await screen.findByText(/No successful drill recorded yet/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Record drill' }));
    await userEvent.click(screen.getAllByRole('button', { name: 'Record drill' }).at(-1)!);
    await waitFor(() => expect(api.recordDrill).toHaveBeenCalledWith(expect.objectContaining({ duration_minutes: 60, result: 'passed' })));
  });
});
