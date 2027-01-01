#!/usr/bin/env node
/**
 * 079 (T029, WP-06): ask the clinic's own responder for the clinic's name, and print the address it answers with.
 *
 * This is the wire half of the Windows proof (`windows-native.yml`, "the clinic's name resolves by itself"). It exists because a test that goes through
 * the operating system's resolver cannot tell "the responder answered" from "something else answered": this asks the responder directly, from a socket
 * this file owns, and the operating system's own path is proved separately by `Resolve-DnsName` with the hosts line removed.
 *
 * A unicast query on purpose. It is a question RFC 6762 §6.7 defines (a query from a port other than 5353 is answered to the port that asked), it does
 * not depend on multicast reaching this machine from itself, and it isolates the one thing this file is for: does the responder answer, correctly.
 *
 * Usage: node mdns-probe.mjs [name] [host] [port]
 *   prints the IPv4 address the responder published, one line, and exits 0
 *   prints nothing and exits 1 when no answer arrives
 */
import dgram from 'node:dgram';

const [, , nameArgument = 'clinic.local', hostArgument = '127.0.0.1', portArgument = '5353'] = process.argv;
const port = Number(portArgument);
const name = nameArgument.replace(/\.$/, '');

const encodeName = (value) => {
  const parts = value.split('.');
  const chunks = [];
  for (const part of parts) {
    const label = Buffer.from(part, 'ascii');
    if (label.length === 0 || label.length > 63) throw new Error(`"${value}" is not a name this can ask for`);
    chunks.push(Buffer.from([label.length]), label);
  }
  chunks.push(Buffer.from([0]));
  return Buffer.concat(chunks);
};

const nameBytes = encodeName(name);
const query = Buffer.alloc(12 + nameBytes.length + 4);
query.writeUInt16BE(0x7a1c, 0); // any id; the answer echoes it
query.writeUInt16BE(0, 2); // a standard query, no recursion desired
query.writeUInt16BE(1, 4);
nameBytes.copy(query, 12);
query.writeUInt16BE(1, 12 + nameBytes.length); // type A
query.writeUInt16BE(1, 12 + nameBytes.length + 2); // class IN

const client = dgram.createSocket('udp4');
const finish = (code) => {
  try {
    client.close();
  } catch {
    // Already closed: the answer is what matters.
  }
  process.exit(code);
};

const timer = setTimeout(() => finish(1), 4000);

client.on('message', (message) => {
  clearTimeout(timer);
  if (message.length < 12 || message.readUInt16BE(6) === 0) finish(1);
  // Walk to the first answer's A record: the name, then type, class, ttl, length and four bytes.
  let offset = 12;
  while (offset < message.length && message[offset] !== 0) {
    if ((message[offset] & 0xc0) === 0xc0) {
      offset += 2;
      break;
    }
    offset += message[offset] + 1;
  }
  if (message[offset] === 0) offset += 1;
  offset += 2 + 2 + 4 + 2;
  if (offset + 4 > message.length) finish(1);
  process.stdout.write(`${message.subarray(offset, offset + 4).join('.')}\n`);
  finish(0);
});

client.on('error', () => finish(1));
client.send(query, port, hostArgument);
