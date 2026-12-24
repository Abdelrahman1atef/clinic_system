import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import * as accounting from '../../api/accounting';
import AccountingEvents from '../../components/accounting/AccountingEvents';
import { adminUser } from '../mocks/api';
import { answerConfirm } from '../confirm';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/accounting', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../api/accounting')>(),
  listAccountingEvents: vi.fn(),
  retryAccountingEvent: vi.fn(),
}));

afterEach(() => vi.resetAllMocks());

const user = { ...adminUser, permissions: [...adminUser.permissions, 'accounting:read', 'accounting:reconcile'] };

it('shows review reasons and queues a reviewed event after explicit confirmation', async () => {
  await switchLanguage('en');
  vi.mocked(accounting.listAccountingEvents).mockResolvedValue([{
    id: 'event-1', book_id: 'book-1', source_kind: 'invoice', source_id: 'source-1', event_kind: 'issued', source_version: 1,
    effective_day: '2026-12-01', status: 'review', attempt_count: 8, last_attempt_at: null, next_attempt_at: null,
    last_error_code: 'accounting_conflict', captured_at: '2026-12-01T00:00:00.000Z', branch_id: 'br1',
  }]);
  vi.mocked(accounting.retryAccountingEvent).mockResolvedValue({} as Awaited<ReturnType<typeof accounting.retryAccountingEvent>>);
  const actor = userEvent.setup();
  renderPage(<AccountingEvents />, { user });
  expect(await screen.findByText('The accounting period or source state must be checked.')).toBeInTheDocument();
  await actor.click(screen.getByRole('button', { name: 'Retry posting' }));
  expect(accounting.retryAccountingEvent).not.toHaveBeenCalled();
  await answerConfirm(actor, 'Return this event to automatic posting?');
  await waitFor(() => expect(accounting.retryAccountingEvent).toHaveBeenCalledWith('event-1'));
});

it('renders the review empty state in Arabic', async () => {
  await switchLanguage('ar');
  vi.mocked(accounting.listAccountingEvents).mockResolvedValue([]);
  renderPage(<AccountingEvents />, { user });
  expect(await screen.findByText('لا توجد أحداث محاسبية تحتاج إلى مراجعة.')).toBeInTheDocument();
});
