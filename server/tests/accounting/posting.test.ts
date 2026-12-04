import appDb from '../../src/config/db';
import { captureAccountingSource, postAccountingSource } from '../../src/modules/accounting/accounting.service';
import { writeWithCurrencyLock } from '../../src/modules/billing-settings/billing-settings.service';
import { runAsOrganization } from '../../src/shared/request-context';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';

beforeAll(seedReferenceRows);
afterAll(disconnectDb);

it('captures and posts once under concurrent replay, with an atomic journal audit', async () => {
  const organization = await prisma.organization.create({ data: { name: 'Accounting posting clinic' } });
  const scope = { organization_id: organization.id };
  const branch = await prisma.branch.create({ data: { ...scope, name: 'Main', code: 'MAIN' } });
  const actor = await prisma.user.create({
    data: { ...scope, branch_id: branch.id, email: 'accounting-posting@example.test', password_hash: 'unused',
      first_name: 'Posting', last_name: 'Actor' },
  });
  const day = new Date('2026-12-01T00:00:00Z');
  const book = await prisma.accountingBook.create({
    data: { ...scope, currency: 'SAR', minor_digits: 2, timezone: 'Asia/Riyadh',
      fiscal_start_month: 1, cutover_day: day, stock_method: 'fifo', activated_at: day },
  });
  const bookScope = { ...scope, book_id: book.id };
  const period = await prisma.accountingPeriod.create({ data: { ...bookScope, start_day: day } });
  await expect(runAsOrganization(organization.id, () =>
    writeWithCurrencyLock(organization.id, 'SAR', 'KWD', () => {
      throw new Error('The currency write should be rejected before the callback');
    }),
  )).rejects.toMatchObject({ status: 409, messageKey: 'billing_settings.currency_locked' });
  const bank = await prisma.accountingAccount.create({
    data: { ...bookScope, code: 'BANK', name_en: 'Bank', name_ar: 'البنك', type: 'asset', statement_key: 'cash' },
  });
  const capital = await prisma.accountingAccount.create({
    data: { ...bookScope, code: 'CAPITAL', name_en: 'Capital', name_ar: 'رأس المال', type: 'equity', statement_key: 'capital' },
  });
  const evidence = {
    ...bookScope, source_kind: 'funding', source_id: 'funding-1', event_kind: 'received', source_version: 1,
    effective_day: day, payload: { received_minor: '100' }, payload_hash: 'funding-hash',
  };
  const capture = (payloadHash: string) => runAsOrganization(organization.id, () =>
    appDb.$transaction((tx) => captureAccountingSource(tx, { ...evidence, payload_hash: payloadHash })),
  );
  const [event, duplicate] = await Promise.all([capture('funding-hash'), capture('funding-hash')]);
  expect(duplicate.id).toBe(event.id);
  await expect(capture('different-hash')).rejects.toMatchObject({ status: 409 });

  const post = () => runAsOrganization(organization.id, () => appDb.$transaction((tx) => postAccountingSource(tx, {
    organizationId: organization.id, bookId: book.id, eventId: event.id,
    payloadHash: evidence.payload_hash, postingMonth: '2026-12-01', actorId: actor.id,
    lines: [
      { accountId: bank.id, branchId: branch.id, debitMinor: 100n, creditMinor: 0n },
      { accountId: capital.id, branchId: branch.id, debitMinor: 0n, creditMinor: 100n },
    ],
  })));
  const posted = await Promise.all([post(), post()]);
  expect(posted.map(({ replayed }) => replayed).sort()).toEqual([false, true]);
  expect(posted[1].journalId).toBe(posted[0].journalId);
  expect(await prisma.auditLog.count({ where: { ...scope, entity_type: 'accounting_journal', entity_id: posted[0].journalId } })).toBe(1);

  await prisma.accountingPeriod.update({ where: { id: period.id }, data: { status: 'published' } });
  const lateEvent = await runAsOrganization(organization.id, () => appDb.$transaction((tx) =>
    captureAccountingSource(tx, { ...evidence, source_id: 'late-funding' }),
  ));
  expect(lateEvent.status).toBe('review');
  await expect(post()).resolves.toMatchObject({ replayed: true });
});
