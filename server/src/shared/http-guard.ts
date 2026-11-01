import dns from 'dns';
import https from 'https';
import net from 'net';
import type { IncomingMessage, RequestOptions } from 'http';

/**
 * 027 (research R7, D-6): the only way the server calls an address an operator or a clinic typed in (channel API URLs,
 * Graph API). HTTPS only, no redirects, every resolved address vetted (no loopback / private / link-local / CGNAT /
 * multicast / reserved ranges), a timeout and a response-size cap.
 */
export class UnsafeRequestError extends Error {
  constructor(public readonly reason: 'protocol' | 'address' | 'redirect' | 'size' | 'timeout' | 'network', message: string) {
    super(message);
    this.name = 'UnsafeRequestError';
  }
}

const blocked = new net.BlockList();
for (const [net4, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net4, prefix, 'ipv4');
for (const [net6, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001::', 32], ['2001:db8::', 32], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['::', 96], ['fec0::', 10], ['100::', 64]] as const) {
  blocked.addSubnet(net6, prefix, 'ipv6');
}

/** True for any address the guard refuses; IPv4-mapped IPv6 (`::ffff:a.b.c.d`) is judged by its IPv4 part. */
export const isBlockedAddress = (address: string): boolean => {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return isBlockedAddress(mapped[1]);
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isBlockedAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  const family = net.isIP(address);
  if (family === 0) return true;
  if (blocked.check(address, family === 4 ? 'ipv4' : 'ipv6')) return true;
  if (family === 6 && /^2002:/i.test(address)) {
    // 6to4 carries its IPv4 destination in the second and third hextets. A missing hextet after :: is zero.
    const parts = address.split(':');
    const high = parseInt(parts[1] || '0', 16);
    const low = parseInt(parts[1] && parts[2] ? parts[2] : '0', 16);
    return isBlockedAddress(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
  }
  return false;
};

export interface SafeRequestOptions {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  headers?: Record<string, string>;
  body?: string | Buffer;
  timeoutMs?: number;
  /** C3-07: a wall-clock limit for the whole exchange (the idle `timeoutMs` alone lets a drip-feeding endpoint hold the worker). */
  totalTimeoutMs?: number;
  maxBytes?: number;
}

export interface SafeResponse {
  status: number;
  headers: IncomingMessage['headers'];
  body: string;
}

/** Seams for tests only: a fake transport and a fake resolver. */
export interface SafeRequestInternals {
  request?: typeof https.request;
  lookup?: (hostname: string) => Promise<string[]>;
}

const resolveAll = async (hostname: string): Promise<string[]> =>
  (await dns.promises.lookup(hostname, { all: true })).map((a) => a.address);

/** Resolves once, refuses if ANY address is blocked, and pins the connection to a vetted address. */
const vettedLookup = (resolver: (hostname: string) => Promise<string[]>) =>
  ((hostname: string, options: unknown, callback: (...args: unknown[]) => void) => {
    const cb = (typeof options === 'function' ? options : callback) as (...args: unknown[]) => void;
    const wantsAll = typeof options === 'object' && options !== null && (options as { all?: boolean }).all === true;
    resolver(hostname)
      .then((addresses) => {
        if (addresses.length === 0) return cb(new UnsafeRequestError('network', `No address for ${hostname}`));
        const bad = addresses.find(isBlockedAddress);
        if (bad) return cb(new UnsafeRequestError('address', `Address ${bad} is not allowed`));
        if (wantsAll) return cb(null, addresses.map((address) => ({ address, family: net.isIP(address) })));
        return cb(null, addresses[0], net.isIP(addresses[0]));
      })
      .catch((err) => cb(err));
  }) as unknown as RequestOptions['lookup'];

/**
 * C3-06: the address an outbound connection that is not HTTP (an SMTP server) may be pinned to. A name is resolved, every address
 * is checked, and the first is returned - the caller connects to that address and keeps the name only for the TLS check, so a
 * DNS answer that changes between this check and the connection cannot move it to an internal host. An IP literal is checked as is.
 */
export const resolveVettedAddress = async (hostname: string, internals: Pick<SafeRequestInternals, 'lookup'> = {}): Promise<string> => {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    if (isBlockedAddress(host)) throw new UnsafeRequestError('address', `Address ${host} is not allowed`);
    return host;
  }
  const addresses = await (internals.lookup ?? resolveAll)(host).catch(() => {
    throw new UnsafeRequestError('network', `Cannot resolve ${host}`);
  });
  if (addresses.length === 0) throw new UnsafeRequestError('network', `Cannot resolve ${host}`);
  const bad = addresses.find(isBlockedAddress);
  if (bad) throw new UnsafeRequestError('address', `Address ${bad} is not allowed`);
  return addresses[0];
};

/**
 * Checks, when an address is SAVED, that it is an `https:` URL without credentials whose host resolves only to public
 * addresses (the same rules `safeRequest` enforces when it is CALLED — the DNS answer may change, so both checks exist).
 * Throws an UnsafeRequestError; resolves quietly otherwise.
 */
export const assertPublicHttpsUrl = async (value: string, internals: Pick<SafeRequestInternals, 'lookup'> = {}): Promise<void> => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new UnsafeRequestError('protocol', 'Invalid URL');
  }
  if (url.protocol !== 'https:' || url.username || url.password) throw new UnsafeRequestError('protocol', 'Only plain https: URLs are allowed');
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(hostname)) {
    if (isBlockedAddress(hostname)) throw new UnsafeRequestError('address', `Address ${hostname} is not allowed`);
    return;
  }
  const addresses = await (internals.lookup ?? resolveAll)(hostname).catch(() => {
    throw new UnsafeRequestError('network', `Cannot resolve ${hostname}`);
  });
  if (addresses.length === 0) throw new UnsafeRequestError('network', `Cannot resolve ${hostname}`);
  const bad = addresses.find(isBlockedAddress);
  if (bad) throw new UnsafeRequestError('address', `Address ${bad} is not allowed`);
};

export const safeRequest = async (opts: SafeRequestOptions, internals: SafeRequestInternals = {}): Promise<SafeResponse> => {
  const { method = 'GET', headers = {}, body, timeoutMs = 10_000, totalTimeoutMs = 30_000, maxBytes = 262_144 } = opts;
  let url: URL;
  try {
    url = new URL(opts.url);
  } catch {
    throw new UnsafeRequestError('protocol', 'Invalid URL');
  }
  if (url.protocol !== 'https:') throw new UnsafeRequestError('protocol', 'Only https: URLs are allowed');
  if (url.username || url.password) throw new UnsafeRequestError('protocol', 'Credentials in the URL are not allowed');

  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const resolver = internals.lookup ?? resolveAll;
  // An IP literal skips DNS; vet it directly.
  if (net.isIP(hostname) && isBlockedAddress(hostname)) throw new UnsafeRequestError('address', `Address ${hostname} is not allowed`);

  const send = internals.request ?? https.request;
  return new Promise<SafeResponse>((resolve, reject) => {
    let settled = false;
    let deadline: NodeJS.Timeout | undefined;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (deadline) clearTimeout(deadline);
      fn();
    };
    const payload = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(body);
    const req = send(
      url,
      {
        method,
        headers: { ...headers, ...(payload ? { 'Content-Length': String(payload.length) } : {}) },
        lookup: vettedLookup(resolver),
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          return done(() => reject(new UnsafeRequestError('redirect', 'Redirects are not followed')));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            req.destroy();
            return done(() => reject(new UnsafeRequestError('size', `Response larger than ${maxBytes} bytes`)));
          }
          chunks.push(chunk);
        });
        res.on('end', () => done(() => resolve({ status, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') })));
        res.on('error', (err) => done(() => reject(err)));
      }
    );
    req.on('timeout', () => {
      req.destroy();
      done(() => reject(new UnsafeRequestError('timeout', `No response within ${timeoutMs} ms`)));
    });
    req.on('error', (err) => done(() => reject(err instanceof UnsafeRequestError ? err : new UnsafeRequestError('network', err.message))));
    deadline = setTimeout(() => {
      req.destroy();
      done(() => reject(new UnsafeRequestError('timeout', `Not finished within ${totalTimeoutMs} ms`)));
    }, totalTimeoutMs);
    deadline.unref?.();
    if (payload) req.write(payload);
    req.end();
  });
};
