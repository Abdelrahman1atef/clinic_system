import request from 'supertest';
import app from '../../src/app';
import appDb from '../../src/config/db';
import { activateAccountingBook } from '../../src/modules/accounting/opening.service';
import { updateSettings } from '../../src/modules/billing-settings/billing-settings.repository';
import { writeWithCurrencyLock } from '../../src/modules/billing-settings/billing-settings.service';
import { bust } from '../../src/modules/entitlement/entitlement.service';
import { runAsOrganization } from '../../src/shared/request-context';
import { bearer, createUserWithRoles, provisionRoles } from '../setup/auth';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';

beforeAll(seedReferenceRows);
afterAll(disconnectDb);

async function draftBook(name: string) {
  const { id: organizationId } = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name } });
  const scope = { organization_id: organizationId };
  const { id: branchId } = await prisma.branch.create({ data: { ...scope, name: 'Main', code: 'MAIN' } });
  const { id: actorId } = await prisma.user.create({
    data: { ...scope, branch_id: branchId, email: `${organizationId}@example.test`, password_hash: 'unused',
      first_name: 'Opening', last_name: 'Actor' },
  });
  const { id: bookId } = await prisma.accountingBook.create({
    data: { ...scope, currency: 'SAR', minor_digits: 2, timezone: 'Asia/Riyadh',
      fiscal_start_month: 1, cutover_day: new Date('2026-12-15'), stock_method: 'fifo' },
  });
  return { organizationId, branchId, actorId, bookId };
}

it('reconciles opening control detail and replays exactly one journal', async () => {
  const book = await draftBook('Clinic with opening balances');
  const scope = { organization_id: book.organizationId, book_id: book.bookId };
  const receivable = await prisma.accountingAccount.create({
    data: { ...scope, code: 'AR', name_en: 'Receivable', name_ar: 'ذمم مدينة',
      type: 'asset', is_control: true, statement_key: 'receivables' },
  });
  const equity = await prisma.accountingAccount.create({
    data: { ...scope, code: 'EQUITY', name_en: 'Equity', name_ar: 'حقوق الملكية',
      type: 'equity', statement_key: 'equity' },
  });
  const lines = [
    { accountId: receivable.id, branchId: book.branchId, debitMinor: 12000n, creditMinor: 0n },
    { accountId: equity.id, branchId: book.branchId, debitMinor: 0n, creditMinor: 12000n },
  ];
  const item = { accountId: receivable.id, branchId: book.branchId, sourceKind: 'opening_evidence',
    sourceId: 'opening-item-1', signedMinor: 12000n };
  const activate = (items: typeof item[]) => runAsOrganization(book.organizationId, () =>
    appDb.$transaction((tx) => activateAccountingBook(tx, { ...book, lines, items })),
  );
  await expect(activate([])).rejects.toMatchObject({ status: 422 });
  await expect(activate([item, item])).rejects.toMatchObject({ status: 422 });
  expect(await prisma.accountingSourceEvent.count({ where: scope })).toBe(0);

  const outcomes = await Promise.all([activate([item]), activate([item])]);
  expect(outcomes.map(({ replayed }) => replayed).sort()).toEqual([false, true]);
  expect(outcomes[0].journalId).toBe(outcomes[1].journalId);
  expect(await prisma.accountingJournal.count({ where: scope })).toBe(1);
  expect(await prisma.accountingJournalLine.count({ where: scope })).toBe(2);
  await expect(activate([{ ...item, sourceId: 'changed-invoice' }])).rejects.toMatchObject({ status: 409 });
});

it('activates zero opening without an empty journal and freezes the book currency', async () => {
  const book = await draftBook('Fresh accounting clinic');
  const activate = () => runAsOrganization(book.organizationId, () =>
    appDb.$transaction((tx) => activateAccountingBook(tx, { ...book, lines: [], items: [] })),
  );
  await expect(activate()).resolves.toEqual({ journalId: null, replayed: false });
  await expect(activate()).resolves.toEqual({ journalId: null, replayed: true });
  await expect(runAsOrganization(book.organizationId, () =>
    writeWithCurrencyLock(book.organizationId, 'SAR', 'KWD', () => {
      throw new Error('The activated book must prevent the currency write');
    }),
  )).rejects.toMatchObject({ status: 409, messageKey: 'billing_settings.currency_locked' });
});

it('rejects stale opening currency when a concurrent currency change takes the lock first', async () => {
  const book = await draftBook('Currency race clinic');
  let startActivation!: () => void;
  const currencyLockHeld = new Promise<void>((resolve) => { startActivation = resolve; });
  let finishCurrencyChange!: () => void;
  const activationStarted = new Promise<void>((resolve) => { finishCurrencyChange = resolve; });
  const change = runAsOrganization(book.organizationId, () =>
    writeWithCurrencyLock(book.organizationId, 'SAR', 'KWD', async (tx) => {
      startActivation();
      await activationStarted;
      return updateSettings(book.organizationId, { currency: 'KWD' }, tx);
    }),
  );
  const activation = runAsOrganization(book.organizationId, async () => {
    await Promise.race([currencyLockHeld, change]);
    return appDb.$transaction((tx) => {
      finishCurrencyChange();
      return activateAccountingBook(tx, { ...book, lines: [], items: [] });
    });
  });
  const [changed, opened] = await Promise.allSettled([change, activation]);
  expect(changed).toMatchObject({ status: 'fulfilled', value: { currency: 'KWD' } });
  expect(opened).toMatchObject({ status: 'rejected', reason: { status: 409 } });
  expect(await prisma.accountingSourceEvent.count({ where: { book_id: book.bookId } })).toBe(0);
});

it('allows only an entitled Owner to activate an opening through the clinic API', async () => {
  const { organizationId, branchId, actorId, bookId } = await draftBook('Opening API clinic');
  const roles = await provisionRoles(organizationId);
  const clinic = { organizationId, branchId, userId: actorId, roleId: roles.owner, roles };
  const foreign = await draftBook('Foreign opening clinic');
  const { token } = await createUserWithRoles(app, clinic, ['owner']);
  const post = (as: string, payload: object) =>
    request(app).post('/api/v1/accounting/openings').set(bearer(as)).send(payload);
  const payload = { bookId, lines: [], items: [] };

  await post(token, payload).expect(403);
  await prisma.tenantFeatureOverride.create({
    data: { organization_id: organizationId, key: 'core.accounting', enabled: true, reason: 'Opening API test',
      ends_at: new Date(Date.now() + 86_400_000), set_by: '00000000-0000-4000-8000-000000000001' },
  });
  await bust(organizationId);
  const admin = await createUserWithRoles(app, clinic, ['admin']);
  await post(admin.token, payload).expect(403);
  await post(token, { ...payload, bookId: foreign.bookId }).expect(404);
  await post(token, { ...payload, lines: [{ debitMinor: 100 }] }).expect(422);
  const activation = await post(token, payload).expect(200);
  expect(activation.body.data).toMatchObject({ journalId: null, replayed: false });
  const replay = await post(token, payload).expect(200);
  expect(replay.body.data).toMatchObject({ journalId: null, replayed: true });
});

it('prepares and reads an opening chart through the accounting API', async () => {
  const organization = await prisma.organization.create({ data: { country: 'KW', name: 'Book setup clinic', currency: 'KWD' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN' } });
  const roles = await provisionRoles(organization.id);
  await prisma.tenantFeatureOverride.create({
    data: { organization_id: organization.id, key: 'core.accounting', enabled: true, reason: 'Book setup test',
      ends_at: new Date(Date.now() + 86_400_000), set_by: '00000000-0000-4000-8000-000000000001' },
  });
  const owner = await createUserWithRoles(app, {
    organizationId: organization.id, branchId: branch.id, userId: branch.id, roleId: roles.owner, roles,
  }, ['owner']);
  const submit = (payload: object) => request(app).post('/api/v1/accounting/book').set(bearer(owner.token)).send(payload);
  const account = { code: 'AR', name_en: 'Receivables', name_ar: 'ذمم مدينة', type: 'asset',
    statement_key: 'receivables', source_mapping: 'patient_receivable', is_control: true };
  const input = { cutover_day: '2026-12-03', fiscal_start_month: 1, stock_method: 'fifo', accounts: [account] };
  await submit({ ...input, accounts: [account, account] }).expect(422);
  await submit({ ...input, accounts: [account, { ...account, code: 'AR2' }] }).expect(422);
  await submit({ ...input, accounts: [{ ...account, type: 'expense' }] }).expect(422);
  const created = (await submit(input).expect(200)).body.data;
  expect(created).toMatchObject({ currency: 'KWD', minor_digits: 3, activated_at: null, accounts: [account] });
  expect((await submit(input).expect(200)).body.data.id).toBe(created.id);
  await submit({ ...input, fiscal_start_month: 2 }).expect(409);
  const fetched = await request(app).get('/api/v1/accounting/book').set(bearer(owner.token)).expect(200);
  expect(fetched.body.data).toEqual(created);
  const reminders = ['deposit_tax', 'prior_corrections', 'payer_terms', 'doctor_contracts'];
  await request(app).put('/api/v1/accounting/book/reminders').set(bearer(owner.token))
    .send({ pending_reminders: reminders }).expect(200);
  await request(app).post('/api/v1/accounting/openings').set(bearer(owner.token))
    .send({ bookId: created.id, lines: [], items: [] }).expect(200);
  const active = await request(app).get('/api/v1/accounting/book').set(bearer(owner.token)).expect(200);
  expect(active.body.data).toMatchObject({ activated_at: expect.any(String), pending_reminders: reminders });
});
