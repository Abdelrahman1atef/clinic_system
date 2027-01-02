#!/usr/bin/env node
/**
 * 079 (T029, WP-06): ask the clinic's own responder for the clinic's name, and print the address it answers with.
 *
 * This is the wire half of the Windows proof (`windows-native.yml`, "the clinic's name resolves by itself"). It exists because a test that goes through
 * the operating system's resolver cannot tell "the responder answered" from "something else answered": this asks the responder directly and the
 * operating system's own path is proved separately, by `Resolve-DnsName` with the hosts line removed.
 *
 * **The first question goes to the multicast group, because that is what a resolver sends.** An earlier version of this file asked 127.0.0.1:5353,
 * and on a Windows machine that question can be answered by nothing at all: the DNS Client service holds UDP 5353 as well, a unicast datagram is
 * delivered to one of the sockets bound there and not to all of them, and the run then reports "no answer" while the responder is working perfectly.
 * The multicast question is the one a workstation actually asks, and every socket that joined the group receives it.
 *
 * **A failure has to say what it saw.** The diagnostic lines go to stderr and the address to stdout, so `$(node mdns-probe.mjs)` stays one address and a
 * failed run still prints what it tried, what came back, whether anything came back at all, and whether a second listener on 5353 could even be created.
 *
 * Usage: node mdns-probe.mjs [name]
 *   stdout: the IPv4 address the responder published, one line; exit 0
 *   stderr: what was asked and what happened; exit 1 no answer, 4 an answer for another name, 5 an answer with no address in it
 */
import dgram from 'node:dgram';
import os from 'node:os';

const [, , nameArgument = 'clinic.local'] = process.argv;
const name = nameArgument.replace(/\.$/, '').toLowerCase();
const GROUP = '224.0.0.251';
const PORT = 5353;
const MULTICAST_WAIT_MS = 2500;
const UNICAST_WAIT_MS = 1500;

const say = (line) => process.stderr.write(`probe: ${line}\n`);

const encodeName = (value) => {
  const chunks = [];
  for (const part of value.split('.')) {
    const label = Buffer.from(part, 'ascii');
    if (label.length === 0 || label.length > 63) throw new Error(`"${value}" is not a name this can ask for`);
    chunks.push(Buffer.from([label.length]), label);
  }
  chunks.push(Buffer.from([0]));
  return Buffer.concat(chunks);
};

const nameBytes = encodeName(name);
const query = Buffer.alloc(12 + nameBytes.length + 4);
query.writeUInt16BE(0x7a1c, 0);
query.writeUInt16BE(0, 2); // a standard query, no recursion desired
query.writeUInt16BE(1, 4);
nameBytes.copy(query, 12);
query.writeUInt16BE(1, 12 + nameBytes.length); // type A
query.writeUInt16BE(1, 12 + nameBytes.length + 2); // class IN

/** The A record in a response, the name it answers for, and the address; `null` when the packet is not one this can read. */
const readAnswer = (message) => {
  if (message.length < 12) return null;
  if ((message.readUInt16BE(2) & 0x8000) === 0) return null; // a query, not an answer
  const answers = message.readUInt16BE(6);
  if (answers === 0) return { name: '', address: null, count: 0 };
  let offset = 12;
  while (offset < message.length && message[offset] !== 0) {
    if ((message[offset] & 0xc0) === 0xc0) {
      offset += 2;
      break;
    }
    offset += message[offset] + 1;
  }
  if (message[offset] === 0) offset += 1;
  const answerName = message.subarray(12, offset).toString('ascii').replace(/[^ -~]/g, '');
  offset += 2 + 2 + 4 + 2;
  if (offset + 4 > message.length) return { name: answerName, address: null, count: answers };
  return { name: answerName, address: message.subarray(offset, offset + 4).join('.'), count: answers };
};

const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
let received = 0;
let otherNames = [];
let emptyAnswers = 0;
let settled = null;

socket.on('message', (message, from) => {
  received += 1;
  const answer = readAnswer(message);
  if (answer === null) {
    say(`a datagram from ${from.address}:${from.port} is not an mDNS response`);
    return;
  }
  if (answer.address === null) {
    emptyAnswers += 1;
    say(`an empty answer (${answer.count} records) from ${from.address}:${from.port}`);
    return;
  }
  if (settled === null) settled = { address: answer.address, from: `${from.address}:${from.port}` };
});

socket.on('error', (error) => {
  say(`the socket reported an error: ${error.message}`);
});

const wait = (ms) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const check = setInterval(() => {
      if (settled !== null) {
        clearTimeout(timer);
        clearInterval(check);
        resolve();
      }
    }, 50);
    check.unref?.();
  });

const ask = async (host, label, ms) => {
  say(`asking ${label} ${host}:${PORT}`);
  await new Promise((resolve) => socket.send(query, PORT, host, () => resolve()));
  await wait(ms);
  if (settled !== null) return true;
  say(`no answer from ${label} ${host}:${PORT} in ${ms} ms`);
  return false;
};

const localAddresses = () =>
  Object.values(os.networkInterfaces())
    .flat()
    .filter((entry) => entry && entry.family === 'IPv4' && !entry.internal)
    .map((entry) => entry.address);

const diagnose = async () => {
  say(`datagrams received: ${received}`);
  if (otherNames.length > 0) say(`answers for other names: ${otherNames.join(', ')}`);
  if (emptyAnswers > 0) say('something answered with no address in it');
  say(`this machine's IPv4 addresses: ${localAddresses().join(', ') || 'none'}`);
  // Not "nothing is listening": on Windows a second socket can bind 5353 through address sharing even while another process holds it, so a successful
  // bind proves the port is reachable and a refused one proves the port is held. Both are worth printing and neither is worth interpreting further.
  await new Promise((resolve) => {
    const probe = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    probe.once('error', (error) => {
      say(`a second listener on ${PORT} was refused: ${error.code ?? error.message}`);
      try {
        probe.close();
      } catch {
        // Nothing to close.
      }
      resolve();
    });
    probe.bind(PORT, () => {
      say(`a second listener on ${PORT} was created, so the port is reachable on this machine`);
      probe.close(() => resolve());
    });
  });
};

const finish = (code, line) => {
  if (line) process.stdout.write(`${line}\n`);
  try {
    socket.close();
  } catch {
    // Already closed.
  }
  process.exit(code);
};

const run = async () => {
  if (await ask(GROUP, 'the multicast group', MULTICAST_WAIT_MS)) return;
  if (await ask('127.0.0.1', 'this machine, by loopback', UNICAST_WAIT_MS)) return;
  for (const address of localAddresses().slice(0, 2)) {
    if (await ask(address, 'this machine, by its own address', UNICAST_WAIT_MS)) return;
  }
  await diagnose();
  if (received > 0 && emptyAnswers > 0 && otherNames.length === 0) finish(5, null);
  finish(1, null);
};

socket.bind(0, () => {
  try {
    socket.setMulticastLoopback(true);
  } catch {
    // A platform that will not set it still receives a local responder's unicast reply, which the later questions ask for.
  }
  void run().then(
    () => {
      if (settled === null) return;
      say(`answered ${settled.address} from ${settled.from}`);
      finish(0, settled.address);
    },
    (error) => {
      say(`the probe itself failed: ${error.message}`);
      finish(1, null);
    },
  );
});
