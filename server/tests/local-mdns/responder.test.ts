import dgram from 'node:dgram';

import { buildQuery } from '../../src/modules/local-mdns/mdns.packet';
import { createMdnsResponder, type MdnsResponder } from '../../src/modules/local-mdns/mdns.responder';

/**
 * 079 (T029, WP-06): the responder over a real socket, on loopback and an ephemeral port, so this runs on any machine with no network and no
 * administrator. Nothing is multicast here - `multicasts` is false off port 5353 - which is exactly the unicast path Windows' resolver uses.
 */

const ask = (port: number, name: string, type = 1): Promise<Buffer | null> =>
  new Promise((resolve, reject) => {
    const client = dgram.createSocket('udp4');
    const timer = setTimeout(() => {
      client.close();
      resolve(null);
    }, 1500);
    client.once('message', (message) => {
      clearTimeout(timer);
      client.close();
      resolve(message);
    });
    client.on('error', (error) => {
      clearTimeout(timer);
      client.close();
      reject(error);
    });
    const query = buildQuery({ id: 0x4242, name, type });
    client.send(query, port, '127.0.0.1');
  });

const recordAddress = (answer: Buffer): number[] => [...answer.subarray(answer.length - 4, answer.length)];
const answerCount = (answer: Buffer): number => answer.readUInt16BE(6);

describe('the responder', () => {
  let responder: MdnsResponder;

  afterEach(async () => {
    if (responder !== undefined) await responder.stop();
  });

  it('answers the clinic name with the address it publishes, in the query\'s own id', async () => {
    responder = createMdnsResponder({ name: 'clinic.local', addresses: ['192.168.1.20'], port: 0 });
    await responder.start();
    const answer = await ask(responder.boundPort(), 'clinic.local');
    expect(answer).not.toBeNull();
    expect(answer?.readUInt16BE(0)).toBe(0x4242);
    expect(answer?.readUInt16BE(2)).toBe(0x8400);
    expect(answerCount(answer as Buffer)).toBe(1);
    expect(recordAddress(answer as Buffer)).toEqual([192, 168, 1, 20]);
  });

  it('answers a name asked in another case, because a resolver is not required to keep it', async () => {
    responder = createMdnsResponder({ name: 'clinic.local', addresses: ['10.0.0.7'], port: 0 });
    await responder.start();
    const answer = await ask(responder.boundPort(), 'CLINIC.Local');
    expect(recordAddress(answer as Buffer)).toEqual([10, 0, 0, 7]);
  });

  it('says nothing at all about another machine\'s name: it is not a name server for the network', async () => {
    responder = createMdnsResponder({ name: 'clinic.local', addresses: ['192.168.1.20'], port: 0 });
    await responder.start();
    expect(await ask(responder.boundPort(), 'printer.local')).toBeNull();
  });

  it('answers AAAA with no records, so a client stops waiting and uses the A record', async () => {
    responder = createMdnsResponder({ name: 'clinic.local', addresses: ['192.168.1.20'], port: 0 });
    await responder.start();
    const answer = await ask(responder.boundPort(), 'clinic.local', 28);
    expect(answer).not.toBeNull();
    expect(answerCount(answer as Buffer)).toBe(0);
  });

  it('answers with the new address once the machine\'s address changes, and never with both', async () => {
    let addresses = ['192.168.1.20'];
    responder = createMdnsResponder({ name: 'clinic.local', addresses, port: 0, refreshMs: 25, resolveAddresses: async () => addresses });
    await responder.start();
    expect(recordAddress((await ask(responder.boundPort(), 'clinic.local')) as Buffer)).toEqual([192, 168, 1, 20]);
    addresses = ['192.168.1.31'];
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(responder.addresses()).toEqual(['192.168.1.31']);
    const answer = await ask(responder.boundPort(), 'clinic.local');
    expect(answerCount(answer as Buffer)).toBe(1);
    expect(recordAddress(answer as Buffer)).toEqual([192, 168, 1, 31]);
  });

  it('stops answering once it is stopped', async () => {
    responder = createMdnsResponder({ name: 'clinic.local', addresses: ['192.168.1.20'], port: 0 });
    await responder.start();
    const port = responder.boundPort();
    await responder.stop();
    expect(await ask(port, 'clinic.local')).toBeNull();
  });

  it('publishes nothing while it has no address to publish, and starts publishing when one appears', async () => {
    let addresses: string[] = [];
    responder = createMdnsResponder({ name: 'clinic.local', addresses, port: 0, refreshMs: 25, resolveAddresses: async () => addresses });
    await responder.start();
    expect(await ask(responder.boundPort(), 'clinic.local')).toBeNull();
    addresses = ['192.168.1.44'];
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(recordAddress((await ask(responder.boundPort(), 'clinic.local')) as Buffer)).toEqual([192, 168, 1, 44]);
  });
});
