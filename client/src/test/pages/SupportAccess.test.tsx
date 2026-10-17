import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SupportAccess from '../../pages/SupportAccess';
import * as supportApi from '../../api/support-access';
import { renderPage } from '../render';
import { switchLanguage, t } from '../setup';
import { adminUser, makeApiError } from '../mocks/api';
import { NAV_SECTIONS, visibleSections } from '../../layout/navigation';

vi.mock('../../api/support-access', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../api/support-access')>();
  return { ...original, get: vi.fn(), setSetting: vi.fn(), approve: vi.fn(), decline: vi.fn(), end: vi.fn() };
});

const session = (over: Partial<supportApi.SupportSessionRow> = {}): supportApi.SupportSessionRow => ({
  id: 's1',
  operator: { id: 'a1', name: 'Sam Support' },
  target_user: { id: 'u9', name: 'Rana Reception' },
  mode: 'read_only',
  ticket_reference: 'T-100',
  reason: 'Cannot see the calendar',
  minutes: 30,
  status: 'active',
  requested_at: '2026-10-14T09:00:00.000Z',
  started_at: '2026-10-14T09:00:00.000Z',
  expires_at: '2026-10-14T09:30:00.000Z',
  ended_at: null,
  ended_by: null,
  ...over,
});

const owner = { ...adminUser, permissions: [...adminUser.permissions, 'support_access:read', 'support_access:manage'] };
const render = (user = owner) => renderPage(<SupportAccess />, { route: '/admin/support-access', path: '/admin/support-access', user });

/** 028 T081 (MVP v1.23 section 25 P46, P51, contracts/ui.md *Support access*): the Owner's setting, requests and sessions. */
describe('<SupportAccess>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    for (const fn of [supportApi.get, supportApi.setSetting, supportApi.approve, supportApi.decline, supportApi.end]) vi.mocked(fn).mockReset();
    vi.mocked(supportApi.get).mockResolvedValue({ setting: 'allowed_with_notice', sessions: [session()] });
  });

  it('shows the setting with what it means, and every session with who, as whom, mode, ticket and status', async () => {
    render();
    expect(await screen.findByDisplayValue(t('support_access.settings.allowed_with_notice'))).toBeInTheDocument();
    expect(screen.getByText(t('support_access.settings_help.allowed_with_notice'))).toBeInTheDocument();
    expect(screen.getByText('Sam Support')).toBeInTheDocument();
    expect(screen.getByText('Rana Reception')).toBeInTheDocument();
    expect(screen.getByText('T-100')).toBeInTheDocument();
    expect(screen.getByText('Cannot see the calendar')).toBeInTheDocument();
    expect(screen.getByText(t('support_access.statuses.active'))).toBeInTheDocument();
  });

  it('saves a changed setting at once', async () => {
    vi.mocked(supportApi.setSetting).mockResolvedValue({ setting: 'off' });
    render();
    await userEvent.selectOptions(await screen.findByLabelText(t('support_access.setting'), { selector: 'select' }), 'off');
    expect(supportApi.setSetting).toHaveBeenCalledWith('off');
    expect(await screen.findByText(t('support_access.saved'))).toBeInTheDocument();
  });

  it('approves and declines a pending request', async () => {
    vi.mocked(supportApi.get).mockResolvedValue({ setting: 'approval_required', sessions: [session({ id: 'p1', status: 'pending', started_at: null, expires_at: null })] });
    vi.mocked(supportApi.approve).mockResolvedValue(session());
    vi.mocked(supportApi.decline).mockResolvedValue(session({ status: 'declined' }));
    render();
    await userEvent.click(await screen.findByRole('button', { name: t('support_access.approve') }));
    expect(supportApi.approve).toHaveBeenCalledWith('p1');
    await userEvent.click(await screen.findByRole('button', { name: t('support_access.decline') }));
    expect(supportApi.decline).toHaveBeenCalledWith('p1');
  });

  it('ends an active session and links its activity to the audit log', async () => {
    vi.mocked(supportApi.end).mockResolvedValue(session({ status: 'ended' }));
    render();
    const link = await screen.findByRole('link', { name: t('support_access.view_activity') });
    expect(link).toHaveAttribute('href', '/admin/audit-logs?support_session=s1');
    await userEvent.click(screen.getByRole('button', { name: t('support_access.end') }));
    expect(supportApi.end).toHaveBeenCalledWith('s1');
  });

  it('shows past sessions without action buttons', async () => {
    vi.mocked(supportApi.get).mockResolvedValue({ setting: 'allowed_with_notice', sessions: [session({ status: 'declined' }), session({ id: 's2', status: 'expired' })] });
    render();
    await screen.findAllByText('Sam Support');
    expect(screen.queryByRole('button', { name: t('support_access.approve') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('support_access.end') })).not.toBeInTheDocument();
  });

  it('is read-only for a holder of Support Access Read alone', async () => {
    vi.mocked(supportApi.get).mockResolvedValue({ setting: 'allowed_with_notice', sessions: [session({ id: 'p1', status: 'pending' })] });
    render({ ...adminUser, permissions: [...adminUser.permissions, 'support_access:read'] });
    await screen.findByText('Sam Support');
    expect(screen.getByLabelText(t('support_access.setting'), { selector: 'select' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: t('support_access.approve') })).not.toBeInTheDocument();
  });

  it('shows an empty state and a failed load as an error', async () => {
    vi.mocked(supportApi.get).mockResolvedValueOnce({ setting: 'off', sessions: [] });
    const { unmount } = render();
    expect(await screen.findByText(t('support_access.none'))).toBeInTheDocument();
    unmount();
    vi.mocked(supportApi.get).mockRejectedValueOnce(makeApiError(500, 'Server down'));
    render();
    expect(await screen.findByText('Server down')).toBeInTheDocument();
  });

  it('is reachable from the sidebar for Support Access Read only', () => {
    const allowed = visibleSections((pairs) => pairs.includes('support_access:read'));
    expect(allowed.flatMap((s) => s.items).map((i) => i.to)).toContain('/admin/support-access');
    const denied = visibleSections(() => false);
    expect(denied.flatMap((s) => s.items).map((i) => i.to)).not.toContain('/admin/support-access');
    expect(NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.to === '/admin/support-access')?.permissions).toEqual(['support_access:read']);
  });
});
