import { EventEmitter } from 'events';
import { isBlockedAddress, resolveVettedAddress, safeRequest, UnsafeRequestError } from '../../src/shared/http-guard';
import type { SafeRequestInternals } from '../../src/shared/http-guard';

/** 027 T010 (research R7): the SSRF guard — refused ranges, https only, no redirects, size cap, pinned lookup. */
describe('isBlockedAddress', () => {
  it.each([
    '127.0.0.1', '127.8.8.8', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1',
    '0.0.0.0', '0.1.2.3', '224.0.0.1', '255.255.255.255', '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1',
    '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1', 'not-an-ip',
    '2002:c0a8:0101::', '2002:0a00:0001::', '2002:7f00:0001::', '2002::', '2002::0808:0808',
    '2001::1', '2001:0:abcd::1', '64:ff9b:1::1',
    // C3-07: IPv4-compatible, deprecated site-local and the discard prefix
    '::1.2.3.4', '::0808:0808', 'fec0::1', 'febf::1', '100::1',
  ])('refuses %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each(['8.8.8.8', '172.32.0.1', '172.15.255.255', '100.63.255.255', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8', '2002:0808:0808::'])(
    'allows %s',
    (address) => {
      expect(isBlockedAddress(address)).toBe(false);
    }
  );
});

type Behaviour = { status?: number; chunks?: string[]; neverRespond?: boolean };

/** A fake `https.request` that runs the vetted lookup first (like Node would) and then answers as scripted. */
const fakeTransport = (behaviour: Behaviour): NonNullable<SafeRequestInternals['request']> =>
  ((url: URL, options: { lookup: (h: string, o: unknown, cb: (...a: unknown[]) => void) => void }, onResponse: (res: EventEmitter) => void) => {
    const req = new EventEmitter() as EventEmitter & { write: () => void; end: () => void; destroy: () => void };
    req.write = () => undefined;
    req.destroy = () => undefined;
    req.end = () => {
      options.lookup(url.hostname, {}, (err: unknown) => {
        if (err) return req.emit('error', err);
        // Node emits 'timeout' on an idle socket; emulate it for a server that never answers.
        if (behaviour.neverRespond) return setTimeout(() => req.emit('timeout'), 5);
        const res = new EventEmitter() as EventEmitter & { statusCode: number; headers: Record<string, string>; resume: () => void };
        res.statusCode = behaviour.status ?? 200;
        res.headers = {};
        res.resume = () => undefined;
        onResponse(res);
        for (const chunk of behaviour.chunks ?? ['{}']) res.emit('data', Buffer.from(chunk));
        res.emit('end');
        return undefined;
      });
    };
    return req;
  }) as unknown as NonNullable<SafeRequestInternals['request']>;

const publicLookup = async () => ['93.184.216.34'];

describe('safeRequest', () => {
  it('refuses a non-https URL and credentials in the URL', async () => {
    await expect(safeRequest({ url: 'http://example.com/x' })).rejects.toMatchObject({ reason: 'protocol' });
    await expect(safeRequest({ url: 'https://user:pw@example.com/x' })).rejects.toMatchObject({ reason: 'protocol' });
    await expect(safeRequest({ url: 'not a url' })).rejects.toMatchObject({ reason: 'protocol' });
  });

  it('refuses an IP literal in a blocked range', async () => {
    await expect(safeRequest({ url: 'https://127.0.0.1/x' })).rejects.toMatchObject({ reason: 'address' });
    await expect(safeRequest({ url: 'https://[::1]/x' })).rejects.toMatchObject({ reason: 'address' });
    await expect(safeRequest({ url: 'https://169.254.169.254/latest/meta-data' })).rejects.toMatchObject({ reason: 'address' });
  });

  it('refuses a host that resolves to a blocked address, even if another address is public', async () => {
    const internals = { request: fakeTransport({}), lookup: async () => ['93.184.216.34', '10.0.0.5'] };
    await expect(safeRequest({ url: 'https://rebind.example.com/x' }, internals)).rejects.toMatchObject({ reason: 'address' });
  });

  it('returns status and body from a public host', async () => {
    const internals = { request: fakeTransport({ chunks: ['{"ok":', 'true}'] }), lookup: publicLookup };
    await expect(safeRequest({ url: 'https://api.example.com/x', method: 'POST', body: '{}' }, internals)).resolves.toMatchObject({
      status: 200,
      body: '{"ok":true}',
    });
  });

  it('does not follow a redirect', async () => {
    const internals = { request: fakeTransport({ status: 302 }), lookup: publicLookup };
    await expect(safeRequest({ url: 'https://api.example.com/x' }, internals)).rejects.toMatchObject({ reason: 'redirect' });
  });

  it('refuses a response over the size cap', async () => {
    const internals = { request: fakeTransport({ chunks: ['a'.repeat(300), 'b'.repeat(300)] }), lookup: publicLookup };
    await expect(safeRequest({ url: 'https://api.example.com/x', maxBytes: 500 }, internals)).rejects.toMatchObject({ reason: 'size' });
  });

  it('times out when nothing answers', async () => {
    const internals = { request: fakeTransport({ neverRespond: true }), lookup: publicLookup };
    await expect(safeRequest({ url: 'https://api.example.com/x', timeoutMs: 20 }, internals)).rejects.toMatchObject({ reason: 'timeout' });
  });

  // C3-07: the idle timeout alone cannot be dripped past - a wall-clock deadline ends the exchange.
  it('ends a drip-feeding endpoint at the total deadline', async () => {
    const dripping: NonNullable<SafeRequestInternals['request']> = ((_url: URL, _options: unknown, _onResponse: unknown) => {
      const req = new EventEmitter() as EventEmitter & { write: () => void; end: () => void; destroy: () => void };
      req.write = () => undefined;
      req.destroy = () => undefined;
      req.end = () => undefined; // never answers and never goes idle
      return req;
    }) as unknown as NonNullable<SafeRequestInternals['request']>;
    await expect(safeRequest({ url: 'https://api.example.com/x', timeoutMs: 60_000, totalTimeoutMs: 30 }, { request: dripping, lookup: publicLookup })).rejects.toMatchObject({ reason: 'timeout' });
  });

  // C3-06: a non-HTTP outbound connection (SMTP) is pinned to a vetted address.
  it('resolveVettedAddress returns the first public address, refuses a name with any blocked one, and checks an IP literal', async () => {
    await expect(resolveVettedAddress('mail.example.com', { lookup: async () => ['93.184.216.34', '1.1.1.1'] })).resolves.toBe('93.184.216.34');
    await expect(resolveVettedAddress('rebind.example.com', { lookup: async () => ['93.184.216.34', '10.0.0.5'] })).rejects.toMatchObject({ reason: 'address' });
    await expect(resolveVettedAddress('nowhere.example.com', { lookup: async () => [] })).rejects.toMatchObject({ reason: 'network' });
    await expect(resolveVettedAddress('127.0.0.1')).rejects.toMatchObject({ reason: 'address' });
    await expect(resolveVettedAddress('8.8.8.8')).resolves.toBe('8.8.8.8');
  });

  it('exports a typed error', () => {
    expect(new UnsafeRequestError('size', 'x')).toBeInstanceOf(Error);
  });
});
