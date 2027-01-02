import dgram, { type Socket } from 'node:dgram';

import { buildQuery } from '../../src/shared/local-mdns/mdns.packet';
import { createMdnsResponder, type MdnsResponder } from '../../src/shared/local-mdns/mdns.responder';

/**
 * 079 (T029, WP-06): the responder over a real socket, on loopback and an ephemeral port, so this runs on any machine with no network and no
 * administrator. Nothing is multicast here - `multicasts` is false off port 5353 - which is exactly the unicast path Windows' resolver uses.
 *
 * The last three cases are the multicast ones, and they run over a stand-in socket rather than a real one: what they assert is what the responder asks the
 * socket to do - join on the interface it publishes, say it is deaf and announce nothing when the join fails, and recover on its own when the network
 * arrives after the service started - and a real group on a build machine would assert the network's behaviour rather than this file's. All three were
 * seen on Windows: a socket that joined and announced but was never delivered to (the machine called itself deaf), a join that failed while the code
 * carried on announcing as though it had not, and a service that started before its adapter had an address.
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
  /**
   * A stand-in socket: it records what the responder asks of it, and it can be told to refuse the membership. Everything the responder needs from a
   * socket is here, and nothing it does not use.
   */
  const fakeSocket = (options: { membershipError?: Error; interfaceError?: Error } = {}) => {
    const sent: Buffer[] = [];
    const interfaces: string[] = [];
    let refusal: Error | null = options.membershipError ?? null;
    const handlers = new Map<string, ((...args: unknown[]) => void)[]>();
    const listen = (event: string, handler: (...args: unknown[]) => void) => {
      handlers.set(event, [...(handlers.get(event) ?? []), handler]);
    };
    const socket = {
      on: (event: string, handler: (...args: unknown[]) => void) => {
        listen(event, handler);
        return socket;
      },
      once: (event: string, handler: (...args: unknown[]) => void) => {
        listen(event, handler);
        return socket;
      },
      off: (event: string, handler: (...args: unknown[]) => void) => {
        handlers.set(event, (handlers.get(event) ?? []).filter((candidate) => candidate !== handler));
        return socket;
      },
      bind: (_port: number, callback: () => void) => callback(),
      address: () => ({ address: '0.0.0.0', family: 'IPv4', port: 5353 }),
      addMembership: () => {
        if (refusal !== null) throw refusal;
      },
      setMulticastInterface: (address: string) => {
        if (options.interfaceError !== undefined) throw options.interfaceError;
        interfaces.push(address);
      },
      send: (packet: Buffer, _port: number, _address: string, callback?: (error?: Error) => void) => {
        sent.push(packet);
        callback?.();
      },
      close: (callback?: () => void) => callback?.(),
    };
    // A machine whose network comes up after the service started, or whose adapter starts failing for another reason: the next attempt is allowed
    // through, or refused with the new error.
    return {
      socket: socket as unknown as Socket,
      sent,
      interfaces,
      allowMembership: () => { refusal = null; },
      refuseWith: (error: Error) => { refusal = error; },
    };
  };

  it('announces out of the interface it joined, so the socket can hear its own announcement', async () => {
    const fake = fakeSocket();
    const events: string[] = [];
    responder = createMdnsResponder({
      name: 'clinic.local',
      addresses: ['10.0.0.5'],
      port: 5353,
      membershipInterface: '10.0.0.5',
      socketFactory: () => fake.socket,
      log: (event) => events.push(event),
    });
    await responder.start();
    // The join is what makes the answer possible; the outgoing interface is what makes the announcement reach the socket that sent it. On a machine
    // with a second NIC the two differ, and without this the responder publishes into one interface and listens on another.
    expect(events).toContain('joined');
    expect(fake.interfaces).toEqual(['10.0.0.5']);
    expect(fake.sent.length).toBeGreaterThan(0);
  });

  it('says it is deaf when the join fails, announces nothing, and does not repeat the warning on every pass', async () => {
    const refusal = Object.assign(new Error('EADDRNOTAVAIL'), { code: 'EADDRNOTAVAIL' });
    const fake = fakeSocket({ membershipError: refusal });
    const events: string[] = [];
    responder = createMdnsResponder({
      name: 'clinic.local',
      addresses: ['10.0.0.5'],
      port: 5353,
      membershipInterface: '10.0.0.5',
      refreshMs: 15,
      socketFactory: () => fake.socket,
      log: (event) => events.push(event),
    });
    await responder.start();
    await new Promise((resolve) => setTimeout(resolve, 90));
    // The failure and its consequence, in that order: an announcement sent after a join that failed is a log that claims the clinic publishes a name on
    // a socket that is receiving nothing.
    expect(events).toContain('join-failed');
    expect(events).toContain('deaf');
    expect(events).not.toContain('joined');
    expect(fake.sent).toEqual([]);
    // Retried, but not re-logged: the retry runs on the refresh pass, and a machine with no network yet must not write two warnings every pass.
    expect(events.filter((event) => event === 'join-failed')).toHaveLength(1);
    expect(events.filter((event) => event === 'deaf')).toHaveLength(1);
  });

  it('recovers by itself when the network arrives after the service started', async () => {
    const refusal = Object.assign(new Error('EADDRNOTAVAIL'), { code: 'EADDRNOTAVAIL' });
    const fake = fakeSocket({ membershipError: refusal });
    const events: string[] = [];
    responder = createMdnsResponder({
      name: 'clinic.local',
      addresses: ['10.0.0.5'],
      port: 5353,
      membershipInterface: '10.0.0.5',
      refreshMs: 15,
      socketFactory: () => fake.socket,
      log: (event) => events.push(event),
    });
    await responder.start();
    expect(events).not.toContain('joined');
    // The interface is there and the address does not change; only the join can succeed now, and only the retry can find that out.
    fake.allowMembership();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(events).toContain('joined');
    expect(events.indexOf('joined')).toBeGreaterThan(events.indexOf('join-failed'));
    expect(fake.sent.length).toBeGreaterThan(0);
    expect(fake.interfaces).toEqual(['10.0.0.5']);
  });
  it('joins the address the machine has now, not the one it had when it started', async () => {
    const fake = fakeSocket();
    let addresses = ['10.0.0.5'];
    const events: { event: string; fields?: Record<string, unknown> }[] = [];
    responder = createMdnsResponder({
      name: 'clinic.local',
      addresses,
      port: 5353,
      membershipInterface: '10.0.0.5',
      refreshMs: 15,
      resolveAddresses: async () => addresses,
      socketFactory: () => fake.socket,
      log: (event, fields) => events.push({ event, fields }),
    });
    await responder.start();
    expect(fake.interfaces).toEqual(['10.0.0.5']);
    const sentAtStart = fake.sent.length;
    // The same machine, a different network: this is the claim the retry rests on, and without the re-read the responder would keep publishing on an
    // interface it no longer has.
    addresses = ['10.0.0.9'];
    await new Promise((resolve) => setTimeout(resolve, 90));
    expect(fake.interfaces).toEqual(['10.0.0.5', '10.0.0.9']);
    const joins = events.filter((entry) => entry.event === 'joined');
    expect(joins).toHaveLength(2);
    expect(joins[1].fields?.interface).toBe('10.0.0.9');
    expect(fake.sent.length).toBeGreaterThan(sentAtStart);
  });

  it('speaks again when the same adapter fails for a different reason', async () => {
    const refusal = Object.assign(new Error('EADDRNOTAVAIL'), { code: 'EADDRNOTAVAIL' });
    const fake = fakeSocket({ membershipError: refusal });
    const events: string[] = [];
    responder = createMdnsResponder({
      name: 'clinic.local',
      addresses: ['10.0.0.5'],
      port: 5353,
      membershipInterface: '10.0.0.5',
      refreshMs: 15,
      socketFactory: () => fake.socket,
      log: (event) => events.push(event),
    });
    await responder.start();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(events.filter((event) => event === 'join-failed')).toHaveLength(1);
    // A disabled adapter or a firewall that changed its mind is the same interface with a new code, and that is worth a new line.
    fake.refuseWith(Object.assign(new Error('EPERM'), { code: 'EPERM' }));
    await new Promise((resolve) => setTimeout(resolve, 90));
    expect(events.filter((event) => event === 'join-failed')).toHaveLength(2);
  });
});
