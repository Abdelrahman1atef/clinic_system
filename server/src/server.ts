import { assertStoredKeysResolvable } from './cli/rewrap-secrets';
import { assertKeysResolvable } from './shared/secret-box';
import type http from 'http';
import { env, isProduction } from './config/env';
import { platformMailWarning } from './shared/mailer';
import { logger } from './config/logger';
// 079 (licence): the watch that records the clock and gives the Owner's warnings, and the key it verifies with.
import { startLicenceWatch, type LicenceWatch } from './shared/licence/licence.watch';
import { vendorLicencePublicKey } from './shared/licence/licence.vendor-key';
import { localIdentity, status as licenceStatus } from './modules/licence/licence.service';
import { notifyLicenceWarning } from './shared/licence/licence.notify';
import { licenceRecipients, singleOrganizationId } from './modules/licence/licence.recipients';
import * as notificationService from './modules/notification/notification.service';
import { logEvent } from './shared/log/events';
import { warmErrorTracking } from './shared/error-tracking';
import { onUncaughtException, onUnhandledRejection } from './shared/log/process';
import { startHeartbeat, stopHeartbeat } from './shared/log/heartbeat';
import app from './app';
import prisma, { assertApplicationRoleIsSafe } from './config/db';
import { assertBypassRoleReads, bypassDb } from './config/db-bypass';
import redisClient from './config/redis';
import { sweepExpired } from './shared/lock';
import { runsApi, runsWorkers } from './shared/process-role';
import { claimResponsibilities, processOwnershipContext, type OwnershipClaim, type Responsibility } from './shared/job-ownership';
import { startWorkerHealthServer } from './shared/worker-health';
import { isDevClockEnabled } from './modules/dev/dev.constants';
import { startDevClock } from './modules/dev/dev.clock';
import { startLocalMdns, stopLocalMdns } from './modules/local-mdns/mdns.service';
import { provisionAllOrganizations } from './modules/permission/permission.service';
import { inconsistentSlugs } from './modules/specialty/specialty.service';
import { auditQueue, closeAudit, startAuditWorker } from './modules/audit/audit.queue';
import { closeBilling, startBillingJobs } from './modules/billing/billing.queue';
import { closeMessages, startMessageWorker } from './modules/message/message.queue';
import { closeCommunication, startCommunicationJobs } from './modules/communication/communication.queue';
import { closeUsage, startUsageJobs } from './modules/usage/usage.queue';
import { closeTrials, startTrialJobs } from './modules/trial/trial.queue';
import { closeLifecycle, startLifecycleJobs } from './modules/lifecycle/lifecycle.queue';
import './modules/lifecycle/lifecycle.steps';
import { closeSubscriptionBilling, startSubscriptionBillingJobs } from './modules/platform-billing/platform-billing.queue';
import { closeEInvoice, startEInvoiceJobs } from './modules/clinic-einvoice/clinic-einvoice.queue';
import { closeCampaigns, startCampaignJobs } from './modules/campaign/campaign.queue';
import { closePatientImportJobs, startPatientImportJobs } from './modules/patient-import/patient-import.queue';
import { closeAccounting, startAccountingJobs } from './modules/accounting/accounting.queue';

// 029 (R9, FR-008): logged once with its stack, then the process exits only after the log line has flushed.
process.on('uncaughtException', (err) => void onUncaughtException(err));
process.on('unhandledRejection', onUnhandledRejection);

/** The real HTTP server once `startServer` binds it — `undefined` until then (and in every test). */
let httpServer: http.Server | undefined;
/** D3 P3: a `worker` process's small /health listener (when WORKER_HEALTH_PORT is set). */
let workerHealthServer: http.Server | undefined;

/** 079 (WP-02 T018): the responsibilities this process claimed at boot, released on shutdown. */
let ownership: OwnershipClaim | undefined;

/** Test-only: lets `tests/observability/shutdown.test.ts` exercise the drain order without binding a real port. */
export const __setHttpServerForTest = (server: http.Server | undefined): void => {
  httpServer = server;
};

/**
 * 026 (contracts/operations.md deploy row): the HTTP server stops accepting new connections and finishes
 * in-flight requests — up to a 10 s drain — *before* the queues, Redis and Prisma close, so a request already
 * being handled never sees its audit write, billing job or database connection vanish mid-response.
 */
export const gracefulShutdown = async (signal: string, server: http.Server | undefined = httpServer): Promise<void> => {
  logEvent('process.stopping', { signal });
  stopHeartbeat();
  // 079 (T029): the clinic's name stops being published before the process goes, with a goodbye so no cache keeps an address that has gone.
  await stopLocalMdns();
  // 079 (licence): a timer, not a job - stopping it is all that is owed; the last record it wrote stays on the disk, which is the point of it.
  licenceWatch?.stop();
  licenceWatch = null;
  // 079 (WP-02 T018): give the responsibilities back before the queues close, so a restart takes them at once rather
  // than waiting for the lease to lapse.
  await ownership?.release();
  ownership = undefined;
  // D3 P3: a worker's /health listener goes first - the platform stops sending it probes while the jobs drain.
  if (workerHealthServer) await new Promise<void>((resolve) => workerHealthServer?.close(() => resolve()));
  if (server) {
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      server.close(done);
      setTimeout(done, 10_000);
    });
  }
  await Promise.allSettled([closeAudit(), closeBilling(), closeMessages(), closeCommunication(), closeUsage(), closeTrials(), closeLifecycle(), closeSubscriptionBilling(), closeEInvoice(), closeCampaigns(), closePatientImportJobs(), closeAccounting(), prisma.$disconnect(), bypassDb.$disconnect(), redisClient.quit()]);
};

process.on('SIGINT', () => void gracefulShutdown('SIGINT').then(() => process.exit(0)));
process.on('SIGTERM', () => void gracefulShutdown('SIGTERM').then(() => process.exit(0)));

/**
 * 079 (licence): the watch, held so the shutdown can stop it.
 *
 * It exists on a local installation for one reason above all: the record of the last moment the clinic's machine saw is what stops a wound-back clock
 * from lengthening a paid period, and that record has to be written by the server on its own schedule rather than only when somebody opens the
 * licence screen.
 */
let licenceWatch: LicenceWatch | null = null;

const startServer = async () => {
  try {
    await prisma.$connect();
    logger.info('Database connected');
    // 028 (research R1): the API role must be subject to row-level security — production refuses to start otherwise.
    await assertApplicationRoleIsSafe({ production: isProduction, warn: (message) => logger.warn('Application database role check', { detail: message }) });
    // #915: and the bypass role must not be - a connection that reads nothing looks like a healthy, empty installation.
    await assertBypassRoleReads({ production: isProduction, warn: (message) => logger.warn('Bypass database role check', { detail: message }) });

    // C7-26: silent non-delivery of the platform's own e-mails - say so once at boot (and the alert counts every dropped mail).
    const mailWarning = platformMailWarning({ production: isProduction, smtpHost: env.SMTP_HOST });
    if (mailWarning) logger.warn('Platform e-mail is not configured', { detail: mailWarning });

    logger.info('Process role', { role: env.PROCESS_ROLE, http: runsApi(env.PROCESS_ROLE), workers: runsWorkers(env.PROCESS_ROLE) });

    // D3 P3: the start-up chores that touch every organisation belong to the process that owns the jobs - an `api` process skips them,
    // so two processes never race to provision the same rows.
    if (runsWorkers(env.PROCESS_ROLE)) {
      // Spec §6 rule 1 / §20: the permission catalogue and the six system roles exist for every organization.
      await provisionAllOrganizations();
      logger.info('Permission catalogue and system roles provisioned');

      // 028 (FR-050): flag, never change, a specialty whose module keys do not match the module registry.
      const inconsistent = await inconsistentSlugs();
      if (inconsistent.length > 0) logger.warn('Specialties with inconsistent module keys', { specialties: inconsistent });
    }

    // 079 (#269): the queue is in the database now, so this process starts without Redis - which is why the unconditional `redisClient.ping()` that used to be
    // here is gone. It stopped a clinic install from starting when the database was fine and only the cache was missing, the opposite of what the local profile is
    // for. What still reads Redis is the cache, the claim keys and the locks (#272, #270); those degrade at their call sites rather than at boot, and the ping comes
    // back with them if the local profile ever needs Redis to be required again. `checkEvictionPolicy` went with it for the same reason: it is advice about a
    // service this process no longer requires in order to run its queue.

    // 079 (#270): claim and lock rows whose retention passed while this installation was down go now, not at the next daily cleanup - a claim is never taken over,
    // so a stale row would keep refusing a new claim until then. A failure here is logged and does not stop the process: the rows are infrastructure, not boot.
    await sweepExpired().catch((err: unknown) => logger.warn('Lock and claim sweep at boot failed', { error: (err as Error).message }));

    // 055: the development clock shift, restored from Redis before any queue or scheduler reads the time.
    if (isDevClockEnabled({ NODE_ENV: process.env.NODE_ENV, DEV_TIME_TRAVEL: env.DEV_TIME_TRAVEL })) {
      await startDevClock();
      logger.warn('DEV_TIME_TRAVEL is ON: the API clock may be shifted — development only');
    }

    // Render free stage (2026-11-24): open the port before the queues, so a deploy that waits for Redis connections
    // (the old instance still holds them) still passes the health check; BullMQ connects once they are free.
    if (runsApi(env.PROCESS_ROLE)) {
      httpServer = app.listen(env.PORT, () => {
        logEvent('process.started', { node: process.version, pid: process.pid, port: env.PORT });
        // 029 (R16, FR-024): the signal the "logs stopped" alert watches instead of raw traffic.
        startHeartbeat();
      });
    } else {
      // D3 P3: a worker has no HTTP API - an optional /health listener for platforms that probe a port, and the same heartbeat.
      if (env.WORKER_HEALTH_PORT > 0) workerHealthServer = await startWorkerHealthServer(env.WORKER_HEALTH_PORT);
      logEvent('process.started', { node: process.version, pid: process.pid, port: env.WORKER_HEALTH_PORT });
      startHeartbeat();
    }
    // 079 (T029, WP-06): the clinic publishes its own name on the clinic's network, so a workstation resolves it with nothing installed there and
    // nothing to keep true. Local profile only, API process only, and a failure here is logged rather than fatal (see modules/local-mdns).
    if (runsApi(env.PROCESS_ROLE)) await startLocalMdns();
    // 079 (WP-02 T018; §23): the responsibilities are claimed before anything is scheduled, and a second process that
    // would own one is refused here with a readable reason. The claim is a lease: a worker that dies stops renewing it,
    // and the next start takes it over.
    // What to stop if a lease is lost after the claim: closing a responsibility's queue lets a job already in hand
    // finish and takes nothing new, so a lost claim never leaves two processes running the same scheduler.
    const stopResponsibility: Record<Responsibility, () => Promise<unknown>> = {
      accounting: closeAccounting,
      audit: closeAudit,
      billing: closeBilling,
      messages: closeMessages,
      communication: closeCommunication,
      usage: closeUsage,
      trials: closeTrials,
      'tenant-lifecycle': closeLifecycle,
      'subscription-billing': closeSubscriptionBilling,
      einvoices: closeEInvoice,
      campaigns: closeCampaigns,
      'patient-imports': closePatientImportJobs,
    };
    ownership = await claimResponsibilities(processOwnershipContext(), {
      onLost: (responsibility, reason) => {
        // Losing a claim is not a warning: another process may own this responsibility now, and two owners run every job
        // twice. Stop it, and say so at the level an operator will see.
        logEvent('jobs.ownership_lost', { responsibility, reason });
        void Promise.resolve(stopResponsibility[responsibility]()).catch(() => undefined);
      },
    });
    const owns = (responsibility: Responsibility): boolean => ownership?.responsibilities.includes(responsibility) ?? false;
    if (ownership.responsibilities.length > 0) {
      logger.info('Job responsibilities claimed', { responsibilities: ownership.responsibilities });
    }

    if (owns('accounting')) {
      await startAccountingJobs();
      logger.info('Accounting source recovery scheduled');
    }

    if (owns('audit')) {
      // Spec §17: audit entries are persisted by a queue worker so requests never wait for them.
      startAuditWorker();
      await auditQueue().waitUntilReady();
      logger.info('Audit queue ready');
    }

    if (owns('billing')) {
      // 022 US9: the hourly overdue sweep (never started under Jest - only this entry point does).
      await startBillingJobs();
      logger.info('Billing jobs scheduled');
    }

    if (owns('messages')) {
      // 023 (MVP v1.18 §13 rule 18): the patient-message send worker; queued messages a crash left behind are re-enqueued.
      await startMessageWorker();
      logger.info('Message worker started');
    }

    if (owns('communication')) {
      // 023 (MVP v1.18 §13 rules 15–16): the automatic messages, evaluated every minute; the daily communication cleanup.
      await startCommunicationJobs();
      logger.info('Communication jobs scheduled');
    }

    // 027 (FR-043): every stored secret must open with a key this server holds - production refuses to start otherwise.
    if (isProduction) await assertStoredKeysResolvable();
    // Live walk 2026-10-20: elsewhere a key file that is set is read now, not at the first seal (a 500 on set-up).
    else if (env.PLATFORM_MASTER_KEY_FILE) assertKeysResolvable([]);

    if (owns('usage')) {
      // 027 (MVP v1.22 §25 P29): the daily per-clinic usage rows, with a catch-up for days missed while down.
      await startUsageJobs();
      logger.info('Usage jobs scheduled');
    }

    if (owns('trials')) {
      // 028 (US6): the daily trial run - notices, trial end, grace end.
      await startTrialJobs();
      logger.info('Trial jobs scheduled');
    }

    if (owns('tenant-lifecycle')) {
      // 034: exports on demand and the daily lifecycle run (deletions, reminders, cleanup, domain checks). §23 keeps this
      // on a local installation: the lifecycle worker carries additional-cost expiry, which is required business
      // behaviour rather than a platform duty.
      await startLifecycleJobs();
      logger.info('Lifecycle jobs scheduled');
    }

    if (owns('subscription-billing')) {
      // 032 (research R9): the hourly subscription billing run - renewals, retries, grace, reminders, e-invoice retries.
      // §23 gives this to the cloud only: a clinic installation does not renew the platform's subscriptions.
      await startSubscriptionBillingJobs();
      logger.info('Subscription billing jobs scheduled');
    }

    if (owns('einvoices')) {
      // 063 (MVP v1.63 §12 rule 43): the clinic e-invoice reporting run, every 5 minutes.
      await startEInvoiceJobs();
      logger.info('E-invoice jobs scheduled');
    }

    if (owns('campaigns')) {
      // 024 (MVP v1.19 §14 rules 15–16): the campaign runner — start, release inside the marketing window, complete.
      await startCampaignJobs();
      logger.info('Campaign jobs scheduled');
    }

    if (owns('patient-imports')) {
      // 026 US5 (R32): the patient-import apply worker and the hourly expired-preview cleanup.
      await startPatientImportJobs();
      logger.info('Patient-import jobs scheduled');
    }

    // 079 (licence): the licence watch. Local installations only - a hosted one has no clinic data root and no licence surface - and only when the data
    // root is configured, so an installation that carries no licence starts nothing and says nothing about one.
    if (env.DEPLOYMENT_PROFILE === 'local' && (env.CLINIC_DATA_ROOT ?? '').trim() !== '') {
      const identity = await localIdentity();
      licenceWatch = startLicenceWatch({
        dataRoot: (env.CLINIC_DATA_ROOT ?? '').trim(),
        identity,
        vendorPublicKey: vendorLicencePublicKey(),
        now: () => new Date(),
        onAssessment: () => undefined,
        // 079 (licence): the warning is delivered, not only logged. A log line is the machine's own record; this is what the Owner hears, and a clinic
        // that never opens the licence screen still hears it. Delivery is not allowed to hold up the watch: the record of the window has already been
        // written by the time this runs, so a failed delivery is a log line rather than a repeated notification.
        onWarning: (assessment, warning) => {
          logger.warn('licence: warning due', { warning, state: assessment.state, reason: assessment.reason });
          void (async () => {
            const organization_id = await singleOrganizationId();
            if (organization_id === null) {
              logger.warn('licence: the warning has no organisation to be delivered to - this installation holds no clinic');
              return;
            }
            await notifyLicenceWarning(
              // The date comes from the licence file through `status`, not from the assessment: the review settled the assessment without a paid-through
              // field, and the notification is the one place that has to name the date.
              { organization_id, assessment, paidThrough: (await licenceStatus()).paidThrough ?? assessment.evaluatedAt, warning },
              { recipients: licenceRecipients, notify: notificationService.notifyLicence, logger: (line) => logger.info('licence: warning delivery', { detail: line }) },
            );
          })().catch((error: unknown) => logger.error('licence: the warning could not be delivered', { error: error instanceof Error ? error.message : String(error) }));
        },
        logger: (event) => logger.info('licence: assessment', event),
      });
      logger.info('Licence watch started');
    }

    // SEC-11: with an error-tracking destination configured the SDK initialises now, not on the first error (see warmErrorTracking); none configured = nothing loaded.
    void warmErrorTracking();
  } catch (error) {
    logger.error('Failed to start server', { error: error instanceof Error ? error.message : String(error) });
    process.exit(1);
  }
};

// Entry-point guard: `tests/observability/shutdown.test.ts` imports `gracefulShutdown` from this module without
// ever wanting a real server bound, a real DB connection opened or the job schedulers started.
if (require.main === module) {
  void startServer();
}
