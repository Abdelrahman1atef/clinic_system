import fs from 'node:fs';
import path from 'node:path';

/**
 * 079 (T029, WP-06): the guards around the responder, kept as a test because the thing they protect is a decision and not a behaviour.
 *
 * The owner's instruction when this was approved: put the two facts the design rests on in the code beside the responder, with the links, "so nobody
 * later simplifies it back to a hosts line". A comment cannot enforce that. These cases can: the reasoning is part of the build, and a change that
 * deletes it, starts the responder outside the local profile, or writes to a machine's filesystem fails here.
 */

const root = path.join(__dirname, '..', '..');
const read = (relative: string): string => fs.readFileSync(path.join(root, relative), 'utf8');

const moduleDirectory = 'src/modules/local-mdns';
const moduleFiles = fs.readdirSync(path.join(root, moduleDirectory)).filter((file) => file.endsWith('.ts'));

describe('the clinic publishes its own name, and only on a clinic\'s own machine', () => {
  it('is started and stopped by the process that serves the clinic', () => {
    const server = read('src/server.ts');
    expect(server).toContain('startLocalMdns()');
    expect(server).toContain('stopLocalMdns()');
    // Started by the API process only: a worker binding the same port on the same machine would be a second responder nobody asked for.
    expect(server).toMatch(/if \(runsApi\(env\.PROCESS_ROLE\)\) await startLocalMdns\(\);/);
  });

  it('does nothing outside the local profile', () => {
    const service = read(`${moduleDirectory}/mdns.service.ts`);
    expect(service).toMatch(/if \(env\.EDGE_MODE !== 'local' \|\| responder !== null\) return;/);
  });

  it('writes nothing on the machine: no hosts file, no record, no file at all', () => {
    for (const file of moduleFiles) {
      const source = read(`${moduleDirectory}/${file}`);
      expect(source).not.toMatch(/from 'node:fs'|require\('node:fs'\)|writeFileSync|appendFileSync/);
    }
  });

  it('carries the two facts it rests on, with their sources', () => {
    // Deleting either line of reasoning is how this becomes "a nice idea with a support burden attached": a name that resolves only inside one
    // program's resolver works in the shell and fails in a browser, and a name that needs Bonjour installed needs a technician at every clinic.
    const responder = read(`${moduleDirectory}/mdns.responder.ts`);
    expect(responder).toContain('https://techcommunity.microsoft.com/blog/networkingblog/mdns-in-the-enterprise/3275777');
    expect(responder).toContain('https://chromium.googlesource.com/chromium/src/+/main/net/dns/README.md');
    expect(responder).toContain('Windows 10');
    expect(responder).toContain('1703');
    expect(responder).toContain('.local');
  });

  it('publishes the default-route address and nothing else, which is the rule the owner set', () => {
    const service = read(`${moduleDirectory}/mdns.service.ts`);
    expect(service).toContain('selectAdvertisedAddresses');
    const addresses = read(`${moduleDirectory}/mdns.addresses.ts`);
    expect(addresses).toContain('defaultRouteAddress');
  });
});
