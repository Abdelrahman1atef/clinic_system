import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Sidebar from '../../layout/Sidebar';
import StaffChat from '../../pages/StaffChat';
import AdminStaffChat from '../../pages/AdminStaffChat';
import * as api from '../../api/staffChat';
import { adminUser, makeApiError } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/staffChat', () => ({
  STAFF_CHAT_READ_EVENT: 'staff-chat:read',
  contacts: vi.fn(), conversations: vi.fn(), open: vi.fn(), messages: vi.fn(), send: vi.fn(), markRead: vi.fn(),
  settings: vi.fn(), setClinic: vi.fn(), setMember: vi.fn(),
}));

const colleague = { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: 'دينا', last_name_ar: 'الطبيبة' };
const message = { id: 'm1', sender_id: 'u2', body: 'Hello from another branch', created_at: '2026-11-21T12:00:00Z' };

describe('staff chat', () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    await switchLanguage('en');
    vi.mocked(api.contacts).mockResolvedValue([colleague]);
    vi.mocked(api.conversations).mockResolvedValue([{ ...colleague, id: 'chat1', peer_id: colleague.id, unread: 1 }]);
    vi.mocked(api.messages).mockResolvedValue({ items: [message], next_cursor: null });
  });

  it('shows the unread message total on the sidebar and refreshes when chat is read', async () => {
    const user = { ...adminUser, permissions: [...adminUser.permissions, 'staff_chat:read'] };
    renderPage(<Sidebar wide collapsed={false} drawerOpen={false} onDrawerClose={vi.fn()} />, { user });
    expect(await screen.findByTestId('staff-chat-badge')).toHaveTextContent('1');
    vi.mocked(api.conversations).mockResolvedValue([]);
    fireEvent(window, new Event(api.STAFF_CHAT_READ_EVENT));
    await waitFor(() => expect(screen.queryByTestId('staff-chat-badge')).not.toBeInTheDocument());
  });

  it('opens an unread conversation, marks the latest message read and retries the same send', async () => {
    const user = userEvent.setup();
    const outgoing = { ...message, id: 'm2', sender_id: adminUser.id, body: 'I can help' };
    vi.mocked(api.send).mockRejectedValueOnce(new Error('Connection interrupted')).mockResolvedValueOnce(outgoing);
    renderPage(<StaffChat />, { route: '/staff-chat', path: '/staff-chat' });
    await user.click(await screen.findByRole('button', { name: /Dina Doctor\s*1 unread/ }));
    expect(await screen.findByText(message.body)).toHaveAttribute('dir', 'auto');
    await waitFor(() => expect(api.markRead).toHaveBeenCalledWith('chat1', message.id, expect.any(AbortSignal)));
    const field = screen.getByRole('textbox', { name: 'Message' });
    await user.type(field, outgoing.body);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByRole('alert');
    expect(field).toHaveValue(outgoing.body);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(field).toHaveValue(''));
    expect(vi.mocked(api.send).mock.calls[1]).toEqual(vi.mocked(api.send).mock.calls[0]);
  });

  it('adds a line with Shift+Enter and sends the multiline message with Enter', async () => {
    const user = userEvent.setup();
    const body = 'First line\nSecond line';
    vi.mocked(api.send).mockResolvedValue({ ...message, id: 'm2', sender_id: adminUser.id, body });
    renderPage(<StaffChat />, { route: '/staff-chat?conversation=chat1', path: '/staff-chat' });
    const field = await screen.findByRole('textbox', { name: 'Message' });
    await user.type(field, 'First line{Shift>}{Enter}{/Shift}Second line');
    expect(field).toHaveValue(body);
    expect(api.send).not.toHaveBeenCalled();

    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
    expect(api.send).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');
    expect(api.send).toHaveBeenCalledExactlyOnceWith('chat1', body, expect.any(String));
    await waitFor(() => expect(field).toHaveValue(''));
  });

  it('removes the conversation and the draft when access is revoked', async () => {
    const user = userEvent.setup();
    vi.mocked(api.send).mockRejectedValue(makeApiError(403, 'Forbidden'));
    renderPage(<StaffChat />, { route: '/staff-chat?conversation=chat1', path: '/staff-chat' });
    expect(await screen.findByText(message.body)).toBeVisible();
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Private draft');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('This conversation is unavailable.')).toBeVisible();
    expect(screen.queryByText(message.body)).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Message' })).not.toBeInTheDocument();
  });

  // issue 111: on `/staff-chat` every number printed on its own line and the name centred on the next, because the row button was as
  // wide as the row (`w-full`) and could not share a line with the number `record-list-item::before` renders. jsdom cannot measure
  // layout, so this pins the shape the layout depends on: the row is a flex line and the button fills what is left of it.
  it('puts each colleague on the same line as its number (issue 111)', async () => {
    vi.mocked(api.conversations).mockResolvedValue([]);
    renderPage(<StaffChat />, { route: '/staff-chat', path: '/staff-chat' });
    const button = await screen.findByRole('button', { name: 'Dina Doctor' });
    const row = button.closest('li');
    expect(row).toHaveClass('record-list-item');
    expect(row?.className).toContain('flex');
    expect(row?.className).toContain('gap-ds-1');
    expect(button.className).toContain('flex-1');
    expect(button.className).not.toContain('w-full');
  });

  // issue 114: the row asked for `justify-between`, which never applied - `Button`'s base carries `justify-center` and the built
  // stylesheet emits `.justify-center` after `.justify-between`, so the names sat centred in the row. Names read down a fixed
  // edge, so the button asks for `justify-start`, which the stylesheet does emit after `.justify-center`.
  it('starts each colleague name at the same edge instead of centring it (issue 114)', async () => {
    vi.mocked(api.conversations).mockResolvedValue([]);
    renderPage(<StaffChat />, { route: '/staff-chat', path: '/staff-chat' });
    const button = await screen.findByRole('button', { name: 'Dina Doctor' });
    expect(button.className).toContain('justify-start');
    expect(button.className).not.toContain('justify-between');
  });

  it('keeps unsent text in its own conversation when switching colleagues', async () => {
    const user = userEvent.setup();
    const other = { ...colleague, id: 'u3', first_name: 'Omar' };
    vi.mocked(api.contacts).mockResolvedValue([colleague, other]);
    vi.mocked(api.conversations).mockResolvedValue([
      { ...colleague, id: 'chat1', peer_id: colleague.id, unread: 0 },
      { ...other, id: 'chat2', peer_id: other.id, unread: 0 },
    ]);
    renderPage(<StaffChat />, { route: '/staff-chat?conversation=chat1', path: '/staff-chat' });
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'A draft for Dina');
    await user.click(await screen.findByRole('button', { name: 'Omar Doctor' }));
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Dina Doctor' }));
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('A draft for Dina');
  });

  it('keeps the missing history reachable after a poll returns a completely new page', async () => {
    const user = userEvent.setup();
    const recent = { ...message, id: 'recent', body: 'Latest unread message' };
    const missed = { ...message, id: 'missed', body: 'Message while the tab was hidden' };
    vi.mocked(api.messages).mockImplementation(async (_id, before) => {
      if (before === 'new-page') return { items: [message, missed], next_cursor: null };
      return { items: [message], next_cursor: 'old-page' };
    });
    renderPage(<StaffChat />, { route: '/staff-chat?conversation=chat1', path: '/staff-chat' });
    await screen.findByText(message.body);
    vi.mocked(api.messages).mockResolvedValueOnce({ items: [recent], next_cursor: 'new-page' });
    fireEvent(document, new Event('visibilitychange'));
    await screen.findByText(recent.body);
    await user.click(screen.getByRole('button', { name: 'Show earlier messages' }));
    expect(await screen.findByText(missed.body)).toBeVisible();
    expect(api.messages).toHaveBeenCalledWith('chat1', 'new-page', expect.any(AbortSignal));
  });

  it('lets the Owner enable chat and grant access from Arabic settings', async () => {
    await switchLanguage('ar');
    vi.mocked(api.settings).mockResolvedValue({ enabled: false, members: [{ ...colleague, staff_chat_enabled: false }] });
    vi.mocked(api.setClinic).mockResolvedValue({ enabled: true });
    vi.mocked(api.setMember).mockResolvedValue({ id: colleague.id, enabled: true });
    const user = userEvent.setup();
    renderPage(<AdminStaffChat />);
    await user.click(await screen.findByRole('button', { name: 'تفعيل المحادثات' }));
    expect(await screen.findByText('محادثات الموظفين مفعّلة للعيادة.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'منح صلاحية المحادثة لـ دينا الطبيبة' }));
    expect(await screen.findByRole('button', { name: 'إلغاء صلاحية المحادثة لـ دينا الطبيبة' })).toBeVisible();
  });
});
