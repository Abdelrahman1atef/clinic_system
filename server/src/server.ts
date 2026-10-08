import { env } from './config/env';
import { logger } from './config/logger';
import app from './app';
import prisma from './config/db';
import redisClient from './config/redis';
import { provisionAllOrganizations } from './modules/permission/permission.service';
import { auditQueue, closeAudit, startAuditWorker } from './modules/audit/audit.queue';
import { closeBilling, startBillingJobs } from './modules/billing/billing.queue';
import { closeMessages, startMessageWorker } from './modules/message/message.queue';
import { closeCommunication, startCommunicationJobs } from './modules/communication/communication.queue';
import { closeCampaigns, startCampaignJobs } from './modules/campaign/campaign.queue';

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception — shutting down', { error: err.message, stack: err.stack });
  process.exit(1);
});

process.on('unhandledRejection', (err: unknown) => {
  logger.error('Unhandled rejection', { error: err instanceof Error ? err.message : String(err) });
});

const shutdown = async (signal: string) => {
  logger.info(`${signal} received — closing connections`);
  await Promise.allSettled([closeAudit(), closeBilling(), closeMessages(), closeCommunication(), closeCampaigns(), prisma.$disconnect(), redisClient.quit()]);
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

const startServer = async () => {
  try {
    await prisma.$connect();
    logger.info('Database connected');

    // Spec §6 rule 1 / §20: the permission catalogue and the six system roles exist for every organisation.
    await provisionAllOrganizations();
    logger.info('Permission catalogue and system roles provisioned');

    await redisClient.ping();
    logger.info('Redis ping successful');

    // Spec §17: audit entries are persisted by a queue worker so requests never wait for them.
    startAuditWorker();
    await auditQueue().waitUntilReady();
    logger.info('Audit queue ready');

    // 022 US9: the hourly overdue sweep (never started under Jest - only this entry point does).
    await startBillingJobs();
    logger.info('Billing jobs scheduled');

    // 023 (MVP v1.18 §13 rule 18): the patient-message send worker; queued messages a crash left behind are re-enqueued.
    await startMessageWorker();
    logger.info('Message worker started');

    // 023 (MVP v1.18 §13 rules 15–16): the automatic messages, evaluated every minute; the daily communication cleanup.
    await startCommunicationJobs();
    logger.info('Communication jobs scheduled');

    // 024 (MVP v1.19 §14 rules 15–16): the campaign runner — start, release inside the marketing window, complete.
    await startCampaignJobs();
    logger.info('Campaign jobs scheduled');

    app.listen(env.PORT, () => {
      logger.info(`Server is running on port ${env.PORT} (${env.NODE_ENV})`);
    });
  } catch (error) {
    logger.error('Failed to start server', { error: error instanceof Error ? error.message : String(error) });
    process.exit(1);
  }
};

startServer();
