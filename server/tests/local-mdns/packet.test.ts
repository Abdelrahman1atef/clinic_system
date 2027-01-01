import { buildAddressAnswer, buildEmptyAnswer, buildQuery, parseQuery } from '../../src/modules/local-mdns/mdns.packet';

/**
 * 079 (T029, WP-06): the bytes. No socket here - the responder's own test opens one. This file is about what the responder is willing to read and what
 * it writes, which is where a responder is either careful or dangerous.
 */

// The name is the first thing in an answer (there is no question section), and it is written as length-prefixed labels.
const nameAt = (message: Buffer): string => {
  const labels: string[] = [];
  let offset = 12;
  while (offset < message.length && message[offset] !== 0) {
    const length = message[offset];
    labels.push(message.subarray(offset + 1, offset + 1 + length).toString('ascii'));
    offset += length + 1;
  }
  return labels.join('.');
};

/** Where the one A record's fixed fields begin: the record is the name, then type, class, ttl, length and four bytes of address. */
const recordAt = (answer: Buffer): number => answer.length - 14;

describe('the query the responder reads', () => {
  it('reads the question a resolver sends', () => {
    const query = parseQuery(buildQuery({ id: 0x1234, name: 'clinic.local' }));
    expect(query).not.toBeNull();
    expect(query?.id).toBe(0x1234);
    expect(query?.questions).toEqual([{ name: 'clinic.local', type: 1, class: 1 }]);
  });

  it('lower-cases the name, so a resolver that asks in another case is still answered', () => {
    const query = parseQuery(buildQuery({ name: 'Clinic.Local' }));
    expect(query?.questions[0].name).toBe('clinic.local');
  });

  it('refuses a response, which is not a question', () => {
    const response = buildAddressAnswer({ name: 'clinic.local', addresses: ['192.168.1.20'], ttl: 60 });
    expect(parseQuery(response)).toBeNull();
  });

  it('refuses an opcode that is not a standard query', () => {
    const query = buildQuery({ name: 'clinic.local' });
    query.writeUInt16BE(0x2800, 2);
    expect(parseQuery(query)).toBeNull();
  });

  it('refuses no questions, and more questions than a resolver sends', () => {
    const none = buildQuery({ name: 'clinic.local' });
    none.writeUInt16BE(0, 4);
    expect(parseQuery(none)).toBeNull();
    const many = buildQuery({ name: 'clinic.local' });
    many.writeUInt16BE(9, 4);
    expect(parseQuery(many)).toBeNull();
  });

  it('refuses a truncated message rather than reading past its end', () => {
    expect(parseQuery(Buffer.from([0x00, 0x01]))).toBeNull();
    expect(parseQuery(buildQuery({ name: 'clinic.local' }).subarray(0, 20))).toBeNull();
  });

  it('reads a name written as a compression pointer to an earlier question', () => {
    const first = buildQuery({ name: 'clinic.local' });
    const message = Buffer.alloc(first.length + 6);
    first.copy(message, 0);
    message.writeUInt16BE(2, 4);
    // The second question: a pointer back to the name at offset 12, then its type and class.
    message.writeUInt16BE(0xc00c, first.length);
    message.writeUInt16BE(1, first.length + 2);
    message.writeUInt16BE(1, first.length + 4);
    const query = parseQuery(message);
    expect(query?.questions.map((question) => question.name)).toEqual(['clinic.local', 'clinic.local']);
  });

  it('refuses a pointer that points at itself instead of looping for ever', () => {
    const message = Buffer.alloc(12 + 6);
    message.writeUInt16BE(1, 4);
    message.writeUInt16BE(0xc00c, 12);
    message.writeUInt16BE(1, 14);
    message.writeUInt16BE(1, 16);
    expect(parseQuery(message)).toBeNull();
  });
});

describe('the answer the responder writes', () => {
  it('is an authoritative response naming the clinic, with one A record per address', () => {
    const answer = buildAddressAnswer({ id: 0x1234, name: 'clinic.local', addresses: ['192.168.1.20', '192.168.1.21'], ttl: 60 });
    expect(answer.readUInt16BE(0)).toBe(0x1234);
    expect(answer.readUInt16BE(2)).toBe(0x8400);
    expect(answer.readUInt16BE(4)).toBe(0);
    expect(answer.readUInt16BE(6)).toBe(2);
    expect(nameAt(answer)).toBe('clinic.local');
  });

  it('sets the cache-flush bit and the ttl, so a host that moved replaces what a cache holds', () => {
    const answer = buildAddressAnswer({ name: 'clinic.local', addresses: ['192.168.1.20'], ttl: 60 });
    const offset = recordAt(answer);
    expect(answer.readUInt16BE(offset)).toBe(1);
    expect(answer.readUInt16BE(offset + 2)).toBe(0x8001);
    expect(answer.readUInt32BE(offset + 4)).toBe(60);
    expect(answer.readUInt16BE(offset + 8)).toBe(4);
    expect([...answer.subarray(offset + 10, offset + 14)]).toEqual([192, 168, 1, 20]);
  });

  it('is a goodbye when the ttl is zero: the same record, so a cache drops exactly what it kept', () => {
    const goodbye = buildAddressAnswer({ name: 'clinic.local', addresses: ['192.168.1.20'], ttl: 0 });
    const offset = recordAt(goodbye);
    expect(goodbye.readUInt32BE(offset + 4)).toBe(0);
    expect([...goodbye.subarray(offset + 10, offset + 14)]).toEqual([192, 168, 1, 20]);
  });

  it('answers AAAA with no answers at all, which is a refusal a resolver acts on at once', () => {
    const empty = buildEmptyAnswer({ id: 7 });
    expect(empty.readUInt16BE(0)).toBe(7);
    expect(empty.readUInt16BE(2)).toBe(0x8400);
    expect(empty.readUInt16BE(6)).toBe(0);
    expect(empty.length).toBe(12);
  });

  it('refuses to write an address that is not an IPv4 address', () => {
    expect(() => buildAddressAnswer({ name: 'clinic.local', addresses: ['192.168.1'], ttl: 60 })).toThrow(/IPv4/);
    expect(() => buildAddressAnswer({ name: 'clinic.local', addresses: ['192.168.1.300'], ttl: 60 })).toThrow(/IPv4/);
  });

  it('refuses a name it cannot write, rather than sending a malformed record', () => {
    expect(() => buildAddressAnswer({ name: '', addresses: ['192.168.1.20'], ttl: 60 })).toThrow(/empty/);
    expect(() => buildAddressAnswer({ name: `${'a'.repeat(64)}.local`, addresses: ['192.168.1.20'], ttl: 60 })).toThrow(/1-63/);
  });
});
