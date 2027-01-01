/**
 * 079 (T029, WP-06): the bytes of the two mDNS messages this installation sends, and the query it reads.
 *
 * The wire format is DNS (RFC 1035) over multicast UDP (RFC 6762), and only three things in it are ever used here: a question naming the clinic, an
 * answer carrying one A record per address, and a goodbye - the same answer with a zero TTL, which is how a responder says "this name is not here any
 * more" so every cache drops it instead of waiting for it to expire.
 *
 * Deliberately no library. The responder answers one name with one record type; a dependency that can do everything would be a surface this
 * installation carries on a clinic's machine for the rest of its life, and `multicast-dns` (the usual choice) also brings a resolver and an
 * advertisement API nobody here needs. The parsing below is written to refuse rather than to guess: a message this file cannot read is dropped, never
 * answered, because a responder that answers a malformed question is a responder an attacker can steer.
 */

/** RFC 6762 §3: the multicast group and port every mDNS participant listens on. */
export const MDNS_PORT = 5353;
export const MDNS_GROUP = '224.0.0.251';

const TYPE_A = 1;
const TYPE_AAAA = 28;
const CLASS_IN = 1;

/** QR = 1 (this is a response) and AA = 1 (the responder is authoritative for the name), no error code. */
const FLAGS_RESPONSE_AUTHORITATIVE = 0x8400;

/** RFC 6762 §10.2: the top bit of the class on an answer says "flush the cache of what this replaces". */
const CLASS_CACHE_FLUSH = 0x8000;

const MAX_QUESTIONS = 8;
const MAX_NAME_BYTES = 255;
const MAX_LABEL_BYTES = 63;

export interface MdnsQuestion {
  /** Lower-cased, with no trailing dot: what a comparison can be made against. */
  name: string;
  type: number;
  /** The class without the unicast-response bit and without the cache-flush bit. */
  class: number;
}

export interface MdnsQuery {
  id: number;
  questions: MdnsQuestion[];
}

const readName = (message: Buffer, start: number): { name: string; next: number } | null => {
  const labels: string[] = [];
  let offset = start;
  let next = start;
  let jumped = false;
  // A pointer may point backwards to another pointer, and a hostile message may point in a circle: the budget is what turns that into a refusal.
  let budget = 32;
  let total = 0;
  for (;;) {
    if (offset >= message.length) return null;
    const length = message[offset];
    if (length === 0) {
      if (!jumped) next = offset + 1;
      return { name: labels.join('.').toLowerCase(), next };
    }
    if ((length & 0xc0) === 0xc0) {
      if (offset + 1 >= message.length) return null;
      const pointer = ((length & 0x3f) << 8) | message[offset + 1];
      if (!jumped) next = offset + 2;
      if (pointer >= message.length) return null;
      offset = pointer;
      jumped = true;
      budget -= 1;
      if (budget < 0) return null;
      continue;
    }
    if ((length & 0xc0) !== 0) return null;
    if (length > MAX_LABEL_BYTES || offset + 1 + length > message.length) return null;
    total += length + 1;
    if (total > MAX_NAME_BYTES) return null;
    labels.push(message.subarray(offset + 1, offset + 1 + length).toString('ascii'));
    offset += 1 + length;
  }
};

const writeName = (name: string): Buffer => {
  const trimmed = name.replace(/\.$/, '');
  if (trimmed === '') throw new Error('an mDNS name cannot be empty');
  const parts = trimmed.split('.');
  const chunks: Buffer[] = [];
  let total = 0;
  for (const part of parts) {
    const label = Buffer.from(part, 'ascii');
    if (label.length === 0 || label.length > MAX_LABEL_BYTES) throw new Error(`the mDNS label "${part}" is not 1-63 bytes`);
    total += label.length + 1;
    if (total > MAX_NAME_BYTES) throw new Error(`the mDNS name "${name}" is longer than ${MAX_NAME_BYTES} bytes`);
    chunks.push(Buffer.from([label.length]), label);
  }
  chunks.push(Buffer.from([0]));
  return Buffer.concat(chunks);
};

const parseIpv4 = (address: string): Buffer => {
  const parts = address.split('.');
  if (parts.length !== 4) throw new Error(`"${address}" is not an IPv4 address`);
  const bytes = parts.map((part) => {
    if (!/^\d{1,3}$/.test(part)) throw new Error(`"${address}" is not an IPv4 address`);
    const value = Number(part);
    if (value > 255) throw new Error(`"${address}" is not an IPv4 address`);
    return value;
  });
  return Buffer.from(bytes);
};

const header = (id: number, questionCount: number, answerCount: number): Buffer => {
  const bytes = Buffer.alloc(12);
  bytes.writeUInt16BE(id & 0xffff, 0);
  bytes.writeUInt16BE(FLAGS_RESPONSE_AUTHORITATIVE, 2);
  bytes.writeUInt16BE(questionCount, 4);
  bytes.writeUInt16BE(answerCount, 6);
  // Authority and additional counts stay zero: this responder carries no NSEC and no additional records.
  return bytes;
};

/**
 * A query, as this module's own tests and the Windows proof lane write one. The responder never sends a query; this exists so that "what a resolver
 * sends" is a function rather than a hand-built buffer in two places.
 */
export const buildQuery = (input: { id?: number; name: string; type?: number }): Buffer => {
  const name = writeName(input.name);
  const bytes = Buffer.alloc(12 + name.length + 4);
  bytes.writeUInt16BE((input.id ?? 0) & 0xffff, 0);
  // Flags zero: a standard query, no recursion desired (mDNS is never recursive).
  bytes.writeUInt16BE(0, 2);
  bytes.writeUInt16BE(1, 4);
  name.copy(bytes, 12);
  bytes.writeUInt16BE(input.type ?? TYPE_A, 12 + name.length);
  bytes.writeUInt16BE(CLASS_IN, 12 + name.length + 2);
  return bytes;
};

/**
 * What a resolver asked, or `null` for anything this responder will not answer: a response rather than a query, an opcode that is not a standard
 * query, no questions, more questions than any resolver sends, or a name this file cannot read.
 */
export const parseQuery = (message: Buffer): MdnsQuery | null => {
  if (message.length < 12) return null;
  const flags = message.readUInt16BE(2);
  if ((flags & 0x8000) !== 0) return null;
  if (((flags >> 11) & 0x0f) !== 0) return null;
  const questionCount = message.readUInt16BE(4);
  if (questionCount < 1 || questionCount > MAX_QUESTIONS) return null;
  const questions: MdnsQuestion[] = [];
  let offset = 12;
  for (let index = 0; index < questionCount; index += 1) {
    const parsed = readName(message, offset);
    if (parsed === null) return null;
    offset = parsed.next;
    if (offset + 4 > message.length) return null;
    const type = message.readUInt16BE(offset);
    const questionClass = message.readUInt16BE(offset + 2) & 0x7fff;
    offset += 4;
    questions.push({ name: parsed.name, type, class: questionClass });
  }
  return { id: message.readUInt16BE(0), questions };
};

/**
 * The answer: one A record per address, with the cache-flush bit set, because a host that changed address must replace what a cache holds rather than
 * add to it. `ttl` 0 is the goodbye.
 */
export const buildAddressAnswer = (input: { id?: number; name: string; addresses: readonly string[]; ttl: number }): Buffer => {
  const name = writeName(input.name);
  const records = input.addresses.map((address) => {
    const record = Buffer.alloc(name.length + 14);
    name.copy(record, 0);
    record.writeUInt16BE(TYPE_A, name.length);
    record.writeUInt16BE(CLASS_IN | CLASS_CACHE_FLUSH, name.length + 2);
    record.writeUInt32BE(input.ttl, name.length + 4);
    record.writeUInt16BE(4, name.length + 8);
    parseIpv4(address).copy(record, name.length + 10);
    return record;
  });
  return Buffer.concat([header(input.id ?? 0, 0, records.length), ...records]);
};

/**
 * A "no answers" reply, used for the one question this responder deliberately answers with nothing: AAAA.
 *
 * The clinic serves IPv4 on the clinic's network, and the only AAAA a Windows host could offer is a link-local `fe80::` address, which a client cannot
 * use without a scope id - Chromium tries it, fails, and spends seconds before falling back to the A record. An empty answer is a refusal a resolver
 * acts on at once; silence is a refusal it waits out.
 */
export const buildEmptyAnswer = (input: { id?: number }): Buffer => header(input.id ?? 0, 0, 0);
