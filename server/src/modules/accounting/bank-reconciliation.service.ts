import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';
import { recordWithin } from '../audit/audit.service';
import { previewBankCsv } from './bank-csv';

// Raw SQL is intentional here: the statement tables are enforced by additive SQL constraints,
// and this avoids teaching the shared Prisma client about an unbounded match relation graph.
type SqlTransaction = Prisma.TransactionClient;
type CsvRow = { line_number: number; transaction_id: string | null; date: string; amount_minor: string; reference: string | null; description: string | null };
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

export async function importBankStatement(tx: SqlTransaction, input: {
  organizationId: string; actorId: string; branchIds?: readonly string[]; accountId: string; statementRef: string; csv: string; minorDigits: number;
}) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: input.organizationId, activated_at: { not: null } }, select: { id: true } });
  if (!book) throw conflict('accounting.book_not_activated');
  const account = await tx.accountingAccount.findFirst({ where: { id: input.accountId, organization_id: input.organizationId,
    book_id: book.id, allows_posting: true, retired_at: null, source_mapping: { in: ['bank', 'processor_clearing'] } }, select: { id: true } });
  if (!account) throw notFound('accounting.account_not_found');
  const parsed = previewBankCsv(input.csv, { minor_digits: input.minorDigits, statement_id: input.statementRef });
  if (parsed.issues.length || !parsed.rows.length) throw conflict('accounting.bank_statement_invalid');
  const contentHash = digest(input.csv);
  await tx.$queryRaw`WITH held AS MATERIALIZED (SELECT pg_advisory_xact_lock(78121, hashtext(${`${input.organizationId}:${book.id}:${account.id}:${input.statementRef}`}))) SELECT true AS locked FROM held`;
  const existing = await tx.$queryRaw<Array<{ id: string; content_hash: string }>>`SELECT id,content_hash FROM bank_statements WHERE organization_id=${input.organizationId}::uuid AND book_id=${book.id}::uuid AND account_id=${account.id}::uuid AND statement_ref=${input.statementRef} FOR UPDATE`;
  if (existing[0]) {
    if (existing[0].content_hash !== contentHash) throw conflict('accounting.idempotency_conflict');
    const rows = await tx.$queryRaw<Array<Record<string, unknown>>>`SELECT id,line_number,transaction_id,transaction_day,amount_minor,reference,description,status FROM bank_statement_lines WHERE organization_id=${input.organizationId}::uuid AND statement_id=${existing[0].id}::uuid ORDER BY line_number`;
    return { id: existing[0].id, replayed: true, lines: rows.map((row: Record<string, unknown>) => ({ ...row, amount_minor: String(row.amount_minor) })) };
  }
  const transactionIds = parsed.rows.map((row) => row.transaction_id).filter((id): id is string => !!id);
  if (transactionIds.length) {
    const duplicated = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM bank_statement_lines WHERE organization_id=${input.organizationId}::uuid
      AND account_id=${account.id}::uuid AND transaction_id=ANY(${transactionIds}::text[]) LIMIT 1`;
    if (duplicated[0]) throw conflict('accounting.bank_transaction_already_imported');
  }
  const statementId = randomUUID();
  const insertedLines: Array<CsvRow & { id: string; status: 'unmatched' }> = [];
  await tx.$executeRaw`INSERT INTO bank_statements(id,organization_id,book_id,account_id,statement_ref,content_hash,imported_by) VALUES (${statementId}::uuid,${input.organizationId}::uuid,${book.id}::uuid,${account.id}::uuid,${input.statementRef},${contentHash},${input.actorId}::uuid)`;
  for (const row of parsed.rows as CsvRow[]) {
    const id = randomUUID();
    await tx.$executeRaw`INSERT INTO bank_statement_lines(id,organization_id,book_id,statement_id,account_id,line_number,transaction_id,transaction_day,amount_minor,reference,description)
      VALUES (${id}::uuid,${input.organizationId}::uuid,${book.id}::uuid,${statementId}::uuid,${account.id}::uuid,${row.line_number},${row.transaction_id},${row.date}::date,${BigInt(row.amount_minor)},${row.reference},${row.description})`;
    insertedLines.push({ ...row, id, status: 'unmatched' });
  }
  await recordWithin(tx as unknown as Prisma.TransactionClient, { organization_id: input.organizationId, user_id: input.actorId, action: 'create', entity_type: 'bank_statement',
    entity_id: statementId, description: `import bank statement ${input.statementRef}`, changes: { account_id: account.id, line_count: parsed.rows.length, content_hash: contentHash } });
  return { id: statementId, replayed: false, lines: insertedLines.map((row) => ({ ...row, amount_minor: row.amount_minor })) };
}

export async function listBankStatements(tx: SqlTransaction, organizationId: string) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: organizationId, activated_at: { not: null } }, select: { id: true } });
  if (!book) throw conflict('accounting.book_not_activated');
  const rows = await tx.$queryRaw<Array<Record<string, unknown>>>`SELECT s.id,s.account_id,s.statement_ref,s.imported_by,s.imported_at,
    count(l.id)::int AS line_count,count(l.id) FILTER(WHERE l.status='unmatched')::int AS unmatched_count,
    count(l.id) FILTER(WHERE l.status='partial')::int AS partial_count,count(l.id) FILTER(WHERE l.status='matched')::int AS matched_count
    FROM bank_statements s LEFT JOIN bank_statement_lines l ON l.organization_id=s.organization_id AND l.book_id=s.book_id AND l.statement_id=s.id
    WHERE s.organization_id=${organizationId}::uuid AND s.book_id=${book.id}::uuid GROUP BY s.id ORDER BY s.imported_at DESC LIMIT 200`;
  return rows;
}

export async function listBankStatementLines(tx: SqlTransaction, input: { organizationId: string; statementId: string; branchIds?: readonly string[] }) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: input.organizationId, activated_at: { not: null } }, select: { id: true } });
  if (!book) throw conflict('accounting.book_not_activated');
  const exists = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM bank_statements WHERE id=${input.statementId}::uuid AND organization_id=${input.organizationId}::uuid AND book_id=${book.id}::uuid`;
  if (!exists[0]) throw notFound('accounting.bank_statement_not_found');
  const lines = await tx.$queryRaw<Array<Record<string, unknown>>>`SELECT l.id,l.account_id,l.line_number,l.transaction_id,l.transaction_day,l.amount_minor,l.reference,l.description,l.status,
    COALESCE(sum(m.amount_minor),0)::bigint AS matched_minor
    FROM bank_statement_lines l LEFT JOIN bank_reconciliation_matches m ON m.organization_id=l.organization_id AND m.book_id=l.book_id AND m.statement_line_id=l.id
    WHERE l.organization_id=${input.organizationId}::uuid AND l.book_id=${book.id}::uuid AND l.statement_id=${input.statementId}::uuid
    GROUP BY l.id ORDER BY l.line_number`;
  return lines.map((line: Record<string, unknown>) => ({ ...line, amount_minor: String(line.amount_minor), matched_minor: String(line.matched_minor) }));
}

export async function listBankMatchCandidates(tx: SqlTransaction, input: { organizationId: string; lineId: string; branchIds?: readonly string[] }) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: input.organizationId, activated_at: { not: null } }, select: { id: true } });
  if (!book) throw conflict('accounting.book_not_activated');
  const lines = await tx.$queryRaw<Array<{ account_id: string; amount_minor: bigint; transaction_day: Date }>>`SELECT account_id,amount_minor,transaction_day FROM bank_statement_lines
    WHERE id=${input.lineId}::uuid AND organization_id=${input.organizationId}::uuid AND book_id=${book.id}::uuid`;
  const statementLine = lines[0];
  if (!statementLine) throw notFound('accounting.bank_statement_line_not_found');
  const sign = statementLine.amount_minor > 0n ? 'debit' : 'credit';
  const rows = await tx.$queryRaw<Array<{ journal_line_id: string; journal_id: string; effective_day: Date; debit_minor: bigint; credit_minor: bigint; remaining_minor: bigint; event_kind: string }>>`SELECT jl.id AS journal_line_id,j.id AS journal_id,j.effective_day,jl.debit_minor,jl.credit_minor,
    abs(jl.debit_minor-jl.credit_minor)-COALESCE(sum(m.amount_minor),0)::bigint AS remaining_minor,e.event_kind
    FROM accounting_journal_lines jl JOIN accounting_journals j ON j.organization_id=jl.organization_id AND j.book_id=jl.book_id AND j.id=jl.journal_id
    JOIN accounting_source_events e ON e.organization_id=j.organization_id AND e.book_id=j.book_id AND e.id=j.event_id
    LEFT JOIN bank_reconciliation_matches m ON m.organization_id=jl.organization_id AND m.book_id=jl.book_id AND m.journal_line_id=jl.id
    WHERE jl.organization_id=${input.organizationId}::uuid AND jl.book_id=${book.id}::uuid AND jl.account_id=${statementLine.account_id}::uuid
      AND ${sign}='debit' AND jl.debit_minor>jl.credit_minor AND j.effective_day BETWEEN ${statementLine.transaction_day}::date-INTERVAL '90 days' AND ${statementLine.transaction_day}::date+INTERVAL '90 days'
      AND (${input.branchIds === undefined} OR jl.branch_id=ANY(${input.branchIds ?? []}::uuid[]))
    GROUP BY jl.id,j.id,e.event_kind HAVING abs(jl.debit_minor-jl.credit_minor)>COALESCE(sum(m.amount_minor),0)::bigint
    UNION ALL
    SELECT jl.id AS journal_line_id,j.id AS journal_id,j.effective_day,jl.debit_minor,jl.credit_minor,
      abs(jl.debit_minor-jl.credit_minor)-COALESCE(sum(m.amount_minor),0)::bigint AS remaining_minor,e.event_kind
    FROM accounting_journal_lines jl JOIN accounting_journals j ON j.organization_id=jl.organization_id AND j.book_id=jl.book_id AND j.id=jl.journal_id
    JOIN accounting_source_events e ON e.organization_id=j.organization_id AND e.book_id=j.book_id AND e.id=j.event_id
    LEFT JOIN bank_reconciliation_matches m ON m.organization_id=jl.organization_id AND m.book_id=jl.book_id AND m.journal_line_id=jl.id
    WHERE jl.organization_id=${input.organizationId}::uuid AND jl.book_id=${book.id}::uuid AND jl.account_id=${statementLine.account_id}::uuid
      AND ${sign}='credit' AND jl.credit_minor>jl.debit_minor AND j.effective_day BETWEEN ${statementLine.transaction_day}::date-INTERVAL '90 days' AND ${statementLine.transaction_day}::date+INTERVAL '90 days'
      AND (${input.branchIds === undefined} OR jl.branch_id=ANY(${input.branchIds ?? []}::uuid[]))
    GROUP BY jl.id,j.id,e.event_kind HAVING abs(jl.debit_minor-jl.credit_minor)>COALESCE(sum(m.amount_minor),0)::bigint
    ORDER BY effective_day DESC LIMIT 100`;
  return rows.map((row) => ({ ...row, debit_minor: row.debit_minor.toString(), credit_minor: row.credit_minor.toString(), remaining_minor: row.remaining_minor.toString() }));
}

export async function matchBankStatementLine(tx: SqlTransaction, input: {
  organizationId: string; actorId: string; branchIds?: readonly string[]; lineId: string; allocations: Array<{ journal_line_id: string; amount_minor: string }>;
}) {
  const book = await tx.accountingBook.findFirst({ where: { organization_id: input.organizationId, activated_at: { not: null } }, select: { id: true } });
  if (!book) throw conflict('accounting.book_not_activated');
  await tx.$queryRaw`SELECT id FROM bank_statement_lines WHERE id=${input.lineId}::uuid AND organization_id=${input.organizationId}::uuid AND book_id=${book.id}::uuid FOR UPDATE`;
  const lineRows = await tx.$queryRaw<Array<{ id: string; amount_minor: bigint; account_id: string; statement_id: string; status: string }>>`SELECT l.id,l.amount_minor,s.account_id,l.statement_id,l.status FROM bank_statement_lines l JOIN bank_statements s ON s.organization_id=l.organization_id AND s.book_id=l.book_id AND s.id=l.statement_id
    WHERE l.id=${input.lineId}::uuid AND l.organization_id=${input.organizationId}::uuid AND l.book_id=${book.id}::uuid`;
  const line = lineRows[0];
  if (!line) throw notFound('accounting.bank_statement_line_not_found');
  if (line.status === 'matched' || line.status === 'review') throw conflict('accounting.bank_statement_line_not_matchable');
  const existing = await tx.$queryRaw<Array<{ total: bigint }>>`SELECT COALESCE(sum(amount_minor),0)::bigint AS total FROM bank_reconciliation_matches WHERE organization_id=${input.organizationId}::uuid AND statement_line_id=${line.id}::uuid`;
  const existingTotal = BigInt(existing[0].total);
  const statementMagnitude = line.amount_minor < 0n ? -line.amount_minor : line.amount_minor;
  let proposed = 0n;
  for (const allocation of input.allocations) {
    const amount = BigInt(allocation.amount_minor);
    if (amount <= 0n) throw conflict('accounting.bank_match_amount_invalid');
    const candidates = await tx.$queryRaw<Array<{ id: string; account_id: string; branch_id: string; debit_minor: bigint; credit_minor: bigint }>>`SELECT jl.id,jl.account_id,jl.branch_id,jl.debit_minor,jl.credit_minor FROM accounting_journal_lines jl JOIN accounting_journals j ON j.organization_id=jl.organization_id AND j.book_id=jl.book_id AND j.id=jl.journal_id
      WHERE jl.id=${allocation.journal_line_id}::uuid AND jl.organization_id=${input.organizationId}::uuid AND jl.book_id=${book.id}::uuid AND j.event_id IS NOT NULL`;
    const candidate = candidates[0];
    if (!candidate || candidate.account_id !== line.account_id || (input.branchIds && !input.branchIds.includes(candidate.branch_id))) throw notFound('accounting.bank_match_candidate_not_found');
    const signed = BigInt(candidate.debit_minor) - BigInt(candidate.credit_minor);
    if ((line.amount_minor > 0n) !== (signed > 0n) || signed === 0n) throw conflict('accounting.bank_match_direction_invalid');
    const prior = await tx.$queryRaw<Array<{ total: bigint }>>`SELECT COALESCE(sum(amount_minor),0)::bigint AS total FROM bank_reconciliation_matches WHERE organization_id=${input.organizationId}::uuid AND journal_line_id=${candidate.id}::uuid`;
    if (BigInt(prior[0].total) + amount > (signed < 0n ? -signed : signed)) throw conflict('accounting.bank_match_candidate_exhausted');
    if (existingTotal + proposed + amount > statementMagnitude) throw conflict('accounting.bank_match_exceeds_statement_line');
    await tx.$executeRaw`INSERT INTO bank_reconciliation_matches(id,organization_id,book_id,statement_line_id,journal_line_id,amount_minor,recorded_by) VALUES (${randomUUID()}::uuid,${input.organizationId}::uuid,${book.id}::uuid,${line.id}::uuid,${candidate.id}::uuid,${amount},${input.actorId}::uuid)`;
    proposed += amount;
  }
  const matched = existingTotal + proposed;
  if (matched > statementMagnitude) throw conflict('accounting.bank_match_exceeds_statement_line');
  const status = matched === statementMagnitude ? 'matched' : 'partial';
  await tx.$executeRaw`UPDATE bank_statement_lines SET status=${status}::"BankStatementLineStatus" WHERE id=${line.id}::uuid AND organization_id=${input.organizationId}::uuid`;
  await recordWithin(tx as unknown as Prisma.TransactionClient, { organization_id: input.organizationId, user_id: input.actorId, action: 'update', entity_type: 'bank_statement_line',
    entity_id: line.id, description: 'match bank statement line', changes: { status, matched_minor: matched.toString() } });
  return { line_id: line.id, status, matched_minor: matched.toString(), amount_minor: (line.amount_minor < 0n ? -line.amount_minor : line.amount_minor).toString() };
}
