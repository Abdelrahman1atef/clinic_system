import { logger } from '../../config/logger';
import { reportError } from '../../shared/error-tracking';
import { extendLock, tryLock, unlock } from '../../shared/lock';
import { asOrganization, organizationsForJob } from '../../shared/jobs';
import type { UnitCredentials } from '../../shared/einvoicing';
import * as repo from './clinic-einvoice.repository';
import { gatewayFor, productionCredentialsOf } from './clinic-einvoice.onboarding';
import { notifyEInvoice } from './clinic-einvoice.notices';
import { EXPIRY_NOTICE_DAYS, type Environment } from './clinic-einvoice.constants';
import { dateInZone } from '../../shared/time';

/**
 * #190: the "once a day" refusal notice is once per **clinic** day. The claim used to be the UTC date, so a clinic in Riyadh - three hours ahead - could be
 * told twice within a quarter of an hour (a refusal at 02:50 local, another at 03:05 local, on either side of UTC midnight) and a clinic behind UTC could
 * miss a day's notice entirely. The day is the one the clinic works in, from the organisation's own zone.
 */
export const refusalClaim = (unitId: string, now: Date, timeZone: string): string => `${unitId}:${dateInZone(now, timeZone)}`;

/**
 * 063 US3 (MVP v1.63 §12 rule 43; spec FR-017..FR-020): the reporting run. Pending documents are sent to ZATCA in chain order, oldest first, one clinic at a
 * time as that clinic. An outage keeps a document pending with a growing pause (5 min, 15 min, 1 h, then hourly) and never drops it; a refusal marks it
 * `rejected` with ZATCA's words and tells the Owner; a repeated answer ("already received") counts as reported. Notices at 20 h and 24 h of waiting, once.
 * The desk never waits for any of this: documents are made at issue, this run only delivers them.
 */
const LOCK_KEY = 'einvoice:tick:lock';
const LOCK_MS = 4 * 60 * 1000;
const BATCH = 50;
const MINUTE = 60_000;

export interface ReportRunResult {
  reported: number;
  cleared: number;
  rejected: number;
  postponed: number;
  warned: number;
  expiring: number;
  errors: number;
  skipped_locked?: true;
}

/** The pause before the next attempt after `attempts` unanswered tries. */
export const nextPause = (attempts: number): number => (attempts <= 1 ? 5 * MINUTE : attempts === 2 ? 15 * MINUTE : 60 * MINUTE);

type Due = Awaited<ReturnType<typeof repo.findPendingInChainOrder>>[number];

const reportOne = async (organization_id: string, doc: Due, creds: UnitCredentials, now: Date, result: ReportRunResult): Promise<'continue' | 'stop'> => {
  const gateway = gatewayFor(doc.environment as Environment);
  const standard = doc.doc_type === 'standard';
  try {
    const answer = standard ? await gateway.clear(doc.xml, doc.hash, doc.uuid, creds) : await gateway.report(doc.xml, doc.hash, doc.uuid, creds);
    const action = standard ? 'clear' : 'report';
    if (answer.status === 'accepted' || answer.status === 'duplicate') {
      const clearedXml = 'clearedXml' in answer ? (answer.clearedXml as string | undefined) : undefined;
      const settled = await repo.updateDocument(doc.id, organization_id, {
        status: standard ? 'cleared' : 'reported',
        reported_at: now,
        next_attempt_at: null,
        attempts: doc.attempts + 1,
        zatca_message: answer.message ?? null,
        ...(clearedXml ? { cleared_xml: clearedXml } : {}),
      });
      if (settled.count === 0) return 'continue'; // someone else settled it first - nothing to record twice
      await repo.createAttempt({ organization_id, document_id: doc.id, action, outcome: answer.status, message: answer.message?.slice(0, 500) });
      if (standard) result.cleared += 1;
      else result.reported += 1;
      return 'continue';
    }
    if (answer.status === 'unauthorized') {
      // The credentials were refused, not the document: it stays pending (still counted against the 24-hour clock), the unit stops for this run, and the Owner is
      // told once a day to renew the certificate. Nothing is marked rejected - a wrong secret would otherwise condemn every valid document of the unit.
      const attempts = doc.attempts + 1;
      const paused = await repo.updateDocument(doc.id, organization_id, { attempts, next_attempt_at: new Date(now.getTime() + nextPause(attempts)), zatca_message: answer.message ?? null });
      if (paused.count === 0) return 'continue';
      await repo.createAttempt({ organization_id, document_id: doc.id, action, outcome: 'unauthorized', message: answer.message?.slice(0, 500) });
      result.postponed += 1;
      await notifyEInvoice(organization_id, 'certificate_refused', {}, refusalClaim(doc.unit_id, now, await repo.findOrganizationTimeZone(organization_id)));
      return 'stop';
    }
    const refused = await repo.updateDocument(doc.id, organization_id, { status: 'rejected', next_attempt_at: null, attempts: doc.attempts + 1, zatca_message: answer.message ?? null });
    if (refused.count === 0) return 'continue';
    await repo.createAttempt({ organization_id, document_id: doc.id, action, outcome: 'rejected', message: answer.message?.slice(0, 500) });
    result.rejected += 1;
    await notifyEInvoice(organization_id, 'rejected', { number: String(doc.icv) }, doc.id);
    // A refused document stays in the chain (its place is used); the next one is still sent.
    return 'continue';
  } catch (err) {
    const attempts = doc.attempts + 1;
    await repo.updateDocument(doc.id, organization_id, { attempts, next_attempt_at: new Date(now.getTime() + nextPause(attempts)) });
    await repo.createAttempt({ organization_id, document_id: doc.id, action: standard ? 'clear' : 'report', outcome: 'unavailable', message: String((err as Error).message).slice(0, 200) });
    result.postponed += 1;
    return 'stop';
  }
};

const warnAbout = async (organization_id: string, now: Date, result: ReportRunResult) => {
  const due = await repo.findDocumentsToWarn(organization_id, now);
  const h = 3_600_000;
  const late = due.filter((d) => now.getTime() - d.first_pending_at.getTime() >= 24 * h && !d.warned_24h_at);
  const near = due.filter((d) => now.getTime() - d.first_pending_at.getTime() >= 20 * h && !d.warned_20h_at && !late.includes(d));
  if (late.length > 0) {
    await notifyEInvoice(organization_id, 'deadline_passed', { count: late.length }, `24:${late[0].id}`);
    for (const d of late) await repo.updateDocument(d.id, organization_id, { warned_24h_at: now, warned_20h_at: d.warned_20h_at ?? now });
    result.warned += late.length;
  }
  if (near.length > 0) {
    await notifyEInvoice(organization_id, 'deadline_near', { count: near.length }, `20:${near[0].id}`);
    for (const d of near) await repo.updateDocument(d.id, organization_id, { warned_20h_at: now });
    result.warned += near.length;
  }
};

/** The Owner and Admins hear at 30 and at 7 days before the certificate expires - once per certificate and threshold (the claim is the unit's expiry date). */
const noticeExpiry = async (organization_id: string, now: Date, result: ReportRunResult) => {
  const unit = await repo.findOnboardedUnitExpiry(organization_id);
  if (!unit?.certificate_expires_at) return;
  const days = Math.floor((unit.certificate_expires_at.getTime() - now.getTime()) / 86_400_000);
  // the nearest threshold already crossed is the one that speaks (a clinic found at 5 days hears the 7-day notice, not both)
  const threshold = [...EXPIRY_NOTICE_DAYS].sort((a, b) => a - b).find((t) => days <= t);
  if (threshold === undefined || days < 0) return;
  if (await notifyEInvoice(organization_id, 'certificate_expiring', { days: Math.max(days, 0) }, `${threshold}:${unit.certificate_expires_at.toISOString()}`)) result.expiring += 1;
};

export const runReportTick = async (now: Date = new Date()): Promise<ReportRunResult> => {
  const result: ReportRunResult = { reported: 0, cleared: 0, rejected: 0, postponed: 0, warned: 0, expiring: 0, errors: 0 };
  const token = await tryLock(LOCK_KEY, LOCK_MS);
  if (!token) return { ...result, skipped_locked: true };
  try {
    const organizations = await organizationsForJob({
      where: { OR: [{ einvoice_documents: { some: { status: 'pending' } } }, { einvoice_settings: { is: { enabled: true } } }] },
      select: { id: true, status: true },
    });
    let lockLost = false;
    // A suspended or cancelled clinic still reports: the 24-hour deadline is ZATCA's, not the subscription's (review finding). Only a deleted clinic is out of reach.
    for (const organization of organizations) {
      if (lockLost) break;
      try {
        await asOrganization(organization.id, async () => {
          const pending = await repo.findPendingInChainOrder(organization.id, BATCH);
          const blockedUnits = new Set<string>();
          const credentials = new Map<string, UnitCredentials | null>();
          for (const doc of pending) {
            // Chain order: a unit's documents go in ICV order; the first one that is not due yet (or that met an outage) holds the later ones back until the next run.
            if (blockedUnits.has(doc.unit_id)) continue;
            if (doc.next_attempt_at && doc.next_attempt_at.getTime() > now.getTime()) {
              blockedUnits.add(doc.unit_id);
              continue;
            }
            // A long run keeps its lock; a run that lost it stops rather than race the one that took over.
            if (!(await extendLock(LOCK_KEY, token, LOCK_MS))) {
              lockLost = true;
              break;
            }
            if (!credentials.has(doc.unit_id)) credentials.set(doc.unit_id, await productionCredentialsOf(organization.id, doc.unit_id));
            const creds = credentials.get(doc.unit_id);
            if (!creds) {
              blockedUnits.add(doc.unit_id);
              continue;
            }
            if ((await reportOne(organization.id, doc, creds, now, result)) === 'stop') blockedUnits.add(doc.unit_id);
          }
          await warnAbout(organization.id, now, result);
          await noticeExpiry(organization.id, now, result);
        });
      } catch (err) {
        result.errors += 1;
        logger.error('E-invoice report step failed', { organization_id: organization.id, error: (err as Error).message });
        void reportError(err as Error, { extra: { job: 'einvoice:tick' } });
      }
    }
  } finally {
    await unlock(LOCK_KEY, token);
  }
  return result;
};
