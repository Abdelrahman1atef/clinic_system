import type http from 'http';
import * as auditQueue from '../../src/modules/audit/audit.queue';
import * as billingQueue from '../../src/modules/billing/billing.queue';
import * as messageQueue from '../../src/modules/message/message.queue';
import * as communicationQueue from '../../src/modules/communication/communication.queue';
import * as campaignQueue from '../../src/modules/campaign/campaign.queue';
import prisma from '../../src/config/db';
import redis from '../../src/config/redis';
import { gracefulShutdown } from '../../src/server';

/**
 * 026 (contracts/operations.md deploy row, FR-031 neighbourhood): on `SIGTERM`/`SIGINT` the HTTP server stops
 * accepting new connections and drains in-flight requests (up to 10 s) *before* the queues, Redis and Prisma close
 * — a request already being handled must never see its audit write, billing job or database connection vanish
 * mid-response.
 */
describe('graceful shutdown (server closes before workers)', () => {
  const mockClosers = () => [
    jest.spyOn(auditQueue, 'closeAudit').mockImplementation(async () => undefined),
    jest.spyOn(billingQueue, 'closeBilling').mockImplementation(async () => undefined),
    jest.spyOn(messageQueue, 'closeMessages').mockImplementation(async () => undefined),
    jest.spyOn(communicationQueue, 'closeCommunication').mockImplementation(async () => undefined),
    jest.spyOn(campaignQueue, 'closeCampaigns').mockImplementation(async () => undefined),
    jest.spyOn(prisma, '$disconnect').mockResolvedValue(undefined as never),
    jest.spyOn(redis, 'quit').mockResolvedValue('OK' as never),
  ];

  afterEach(() => jest.restoreAllMocks());

  it('closes the HTTP server (draining) before closing the queues, Redis and Prisma', async () => {
    const order: string[] = [];
    const fakeServer = {
      close: (cb: () => void) => {
        order.push('http');
        cb();
      },
    } as unknown as http.Server;

    jest.spyOn(auditQueue, 'closeAudit').mockImplementation(async () => void order.push('audit'));
    jest.spyOn(billingQueue, 'closeBilling').mockImplementation(async () => void order.push('billing'));
    jest.spyOn(messageQueue, 'closeMessages').mockImplementation(async () => void order.push('messages'));
    jest.spyOn(communicationQueue, 'closeCommunication').mockImplementation(async () => void order.push('communication'));
    jest.spyOn(campaignQueue, 'closeCampaigns').mockImplementation(async () => void order.push('campaigns'));
    jest.spyOn(prisma, '$disconnect').mockResolvedValue(undefined as never);
    jest.spyOn(redis, 'quit').mockResolvedValue('OK' as never);

    await gracefulShutdown('SIGTERM', fakeServer);

    expect(order[0]).toBe('http');
    expect(order.slice(1).sort()).toEqual(['audit', 'billing', 'campaigns', 'communication', 'messages']);
  });

  it('closes the queues, Redis and Prisma even with no HTTP server to drain (never started)', async () => {
    const spies = mockClosers();
    await expect(gracefulShutdown('SIGTERM', undefined)).resolves.toBeUndefined();
    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1);
  });

  it('does not hang past the 10 s drain cap when the server never finishes closing', async () => {
    jest.useFakeTimers();
    mockClosers();
    const fakeServer = { close: () => undefined } as unknown as http.Server; // never calls its callback
    const promise = gracefulShutdown('SIGTERM', fakeServer);
    await jest.advanceTimersByTimeAsync(10_000);
    await expect(promise).resolves.toBeUndefined();
    jest.useRealTimers();
  });
});
