import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ca from '../src/ca.js';

/**
 * T029-01 (079 WP-06), step 2: the certificate rules that can be checked without a Windows machine, a certificate store or an elevation prompt.
 *
 * The shell reads the local authority's root from a path on the clinic's own server, and Caddy serves it from a route in `deploy/Caddyfile`.
 * Nothing in either language checks the other, so a change to one is a page that silently stops working on a machine that has no other way to
 * tell - the address is compiled in and the clinic cannot fix it. That is the first test here; the rest are the rules the Tauri shell asserted
 * and still hold, because they were never about the toolkit.
 */
const root = path.resolve(import.meta.dirname, '..');
const repo = path.resolve(root, '..');
const source = fs.readFileSync(path.join(root, 'src', 'ca.js'), 'utf8');
const caddyfile = fs.readFileSync(path.join(repo, 'deploy', 'Caddyfile'), 'utf8');
const page = fs.readFileSync(path.join(root, 'ui', 'index.html'), 'utf8');
const preload = fs.readFileSync(path.join(root, 'src', 'preload.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');

test('the shell asks for the path the edge serves the local root on', () => {
  const declared = source.match(/const CA_ROOT_PATH = '([^']+)'/)?.[1];
  assert.equal(declared, '/local-ca.crt');
  assert.ok(caddyfile.includes(`@localCaRoot path ${declared}\n`), 'deploy/Caddyfile does not serve the path the shell requests');
  // And it serves the authority Caddy creates, not some other file that happens to sit at that path.
  const block = caddyfile.match(/@localCaRoot path [^\n]+\nhandle @localCaRoot \{\n([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(block, /root \* \/data\/caddy\/pki\/authorities\/local/);
  assert.match(block, /rewrite \* \/root\.crt/);
  assert.match(block, /file_server/);
});

test('one unverified request in each half of the product, and both are the root fetch', () => {
  // Named rather than counted loosely: one file, one exact line, in the app and in the installer's script. A second unverified request in either
  // half fails here - and so does moving this one somewhere the comment above it would no longer explain it.
  const files = fs.readdirSync(path.join(root, 'src')).filter((name) => name.endsWith('.js'));
  const found = [];
  for (const name of files) {
    fs.readFileSync(path.join(root, 'src', name), 'utf8')
      .split('\n')
      .forEach((line, index) => {
        if (line.includes('rejectUnauthorized')) found.push({ file: `src/${name}`, line: index + 1, text: line.trim() });
      });
  }
  assert.deepEqual(found, [{ file: 'src/ca.js', line: found[0]?.line ?? 0, text: 'rejectUnauthorized: false,' }]);

  // The installer's script makes the same one request, in PowerShell, and is held to the same count: a reader who sees "exactly one" in the app
  // would otherwise be reading a count of one directory.
  const installer = fs.readFileSync(path.join(root, 'installer/trust-root.ps1.in'), 'utf8');
  const unverified = installer.split('\n').filter((line) => line.includes('ServerCertificateValidationCallback'));
  assert.equal(unverified.length, 2, 'set before the one request and cleared after it, and nowhere else');
  // A compiled method, not a scriptblock: Windows PowerShell 5.1 runs the TLS callback on a thread with no runspace, so the scriptblock form throws
  // inside the handshake and the request fails with "an unexpected error occurred on a send" - which is what the Windows proof got, ten attempts
  // running, while the same server answered the app.
  assert.match(unverified[0], /\$accept\b/, 'the property is set from the delegate, not from the method');
  assert.match(installer, /CreateDelegate\(\[System\.Net\.Security\.RemoteCertificateValidationCallback\]/, 'a PSMethod will not convert to the delegate on 5.1');
  // `SslPolicyErrors` is in `System.Net.Security`, not `System.Net`: without that using the type does not compile, and the whole trust step dies on a
  // compiler error the install swallows.
  assert.match(installer, /using System\.Net\.Security;/, 'the type definition compiles');
  assert.match(unverified[1], /=\s*\$null/, 'and cleared after the one request');
  // Cleared in a `finally`, so the window is the block's length by construction: a terminating error inside a `catch` would otherwise leave the one
  // unverified connection open for the rest of the process.
  assert.match(installer, /finally \{\s*\r?\n\s*\[Net\.ServicePointManager\]::ServerCertificateValidationCallback = \$null/, 'cleared in a finally');
  assert.doesNotMatch(installer, /ServerCertificateValidationCallback\s*=\s*\{/, 'the scriptblock form cannot work here');
  assert.ok(installer.includes('Invoke-WebRequest -Uri "$address/local-ca.crt"'));
  // Both halves ask for the same path, and both say why skipping verification here is a decision rather than an oversight.
  assert.match(source, /const url = new URL\(CA_ROOT_PATH, address\);/);
  assert.match(source, /https\.request\(/);
  const docblock = source.slice(source.indexOf('/**\n * Read the authority'), source.indexOf('async function fetchRoot'));
  assert.match(docblock, /trust-on-first-use/);
  const above = source.slice(source.indexOf('rejectUnauthorized') - 200, source.indexOf('rejectUnauthorized'));
  assert.match(above, /The one unverified request in this build/);
  assert.match(installer, /The one connection this script cannot verify/);
});

test('a certificate that is not one is refused before it can reach the store', () => {
  const pem = (der) => `-----BEGIN CERTIFICATE-----\n${der.toString('base64')}\n-----END CERTIFICATE-----\n`;
  const der = Buffer.from([0x30, 0x03, 0x02, 0x01, 0x00]);
  assert.deepEqual(ca.decodePem(pem(der)), der);
  assert.throws(() => ca.decodePem('<html>not found</html>'), /BEGIN line/);
  assert.throws(() => ca.decodePem('-----BEGIN CERTIFICATE-----\n-----END CERTIFICATE-----\n'), /no body/);
  // Base64 of "hello": it decodes, and it is not DER.
  assert.throws(() => ca.decodePem('-----BEGIN CERTIFICATE-----\naGVsbG8=\n-----END CERTIFICATE-----\n'), /not DER/);
});

test('the digests are the ones the page and the store use', () => {
  // Known values for the empty input, so the formatting is asserted rather than described.
  assert.equal(ca.fingerprint(Buffer.alloc(0)), 'E3:B0:C4:42:98:FC:1C:14:9A:FB:F4:C8:99:6F:B9:24:27:AE:41:E4:64:9B:93:4C:A4:95:99:1B:78:52:B8:55');
  assert.equal(ca.thumbprint(Buffer.alloc(0)), 'DA39A3EE5E6B4B0D3255BFEF95601890AFD80709');
});

test('the state is the store\'s answer, and the installer\'s record is only a claim', () => {
  const served = { sha1: 'AABB', sha256: 'AA:BB' };
  const marker = { thumbprint: 'AABB', sha256: 'AA:BB', installedAt: '2026-12-19T00:00:00Z', by: 'installer' };

  // The four answers, each decided by the store and nothing else.
  assert.equal(ca.stateOf(served, 'certsha1:aabb,', null).state, 'trusted');
  assert.equal(ca.stateOf(served, 'certsha1:ccdd,', null).state, 'untrusted');
  assert.equal(ca.stateOf(served, null, null).state, 'unknown');
  assert.equal(ca.stateOf(null, null, null).state, 'unreachable');

  // A record that says "installed" while the store does not hold it is reported as untrusted, with the disagreement named. This is the rule the
  // reviewer's line is about: a step must not announce a state it did not establish.
  const stale = ca.stateOf(served, 'certsha1:ccdd,', marker);
  assert.equal(stale.state, 'untrusted');
  assert.equal(stale.record.inStore, false);
  assert.equal(stale.record.matchesServed, true);

  // A record for a different certificate than the server is serving now.
  const other = ca.stateOf(served, 'certsha1:aabb,', { ...marker, thumbprint: 'EEFF' });
  assert.equal(other.state, 'trusted');
  assert.equal(other.record.matchesServed, false);
  assert.equal(other.record.inStore, false);

  // With the store unreadable, a record cannot make the answer anything but unknown.
  assert.equal(ca.stateOf(served, null, marker).state, 'unknown');
  // And a machine with no record at all reports none, rather than an empty one.
  assert.equal(ca.stateOf(served, 'certsha1:aabb,', null).record, null);
});

test('removal addresses the certificate the install added, not the one served now', () => {
  const served = { sha1: 'AABB', sha256: 'AA:BB' };
  const record = { thumbprint: 'EEFF', inStore: true };
  // The case this exists for: the clinic's root was re-created after the install. Removing the served thumbprint would delete nothing and leave
  // the installed root trusted, so the recorded one wins while the store still holds it.
  assert.equal(ca.removalThumbprint(served, record), 'EEFF');
  // No record, or one the store no longer holds: the served root is the only certificate this app can name.
  assert.equal(ca.removalThumbprint(served, null), 'AABB');
  assert.equal(ca.removalThumbprint(served, { thumbprint: 'EEFF', inStore: false }), 'AABB');
  assert.equal(ca.removalThumbprint(null, null), null);
});

test('the elevated command carries the arguments and the consent prompt', () => {
  const args = ['-addstore', '-f', 'Root', 'C:\\Users\\clinic\\clinic-local-ca.crt'];
  const { program, args: argv } = ca.elevatedCertutil(args);
  assert.equal(program, 'powershell');
  const script = argv.at(-1);
  assert.ok(script.includes('\'"-addstore"\',\'"-f"\',\'"Root"\',\'"C:\\Users\\clinic\\clinic-local-ca.crt"\''));
  assert.ok(script.includes('-Verb RunAs'));
  assert.ok(script.includes('-Wait'));
  // An argument that could end the quoting is refused, not escaped into a different command - and so is anything PowerShell would expand, so a
  // future change of quoting cannot turn a profile name into a command.
  assert.throws(() => ca.elevatedCertutil(['-addstore', "it's"]), /cannot carry/);
  assert.throws(() => ca.elevatedCertutil(['-addstore', 'say "hi"']), /cannot carry/);
  assert.throws(() => ca.elevatedCertutil(['-addstore', 'C:\\Users\\a$(calc)\\clinic-local-ca.crt']), /cannot carry/);
  assert.throws(() => ca.elevatedCertutil(['-addstore', 'C:\\Users\\a`calc\\clinic-local-ca.crt']), /cannot carry/);
});

test('a path with a space reaches certutil as one argument', () => {
  const args = ['-addstore', '-f', 'Root', 'C:\\Users\\Man Atef\\clinic-local-ca.crt'];
  const script = ca.elevatedCertutil(args).args.at(-1);
  assert.ok(script.includes('\'"C:\\Users\\Man Atef\\clinic-local-ca.crt"\''));
  assert.ok(!script.includes("'C:\\Users\\Man Atef"));
});

test('off Windows, the install refuses with a reason instead of pretending', async () => {
  if (process.platform === 'win32') return;
  await assert.rejects(() => ca.remove('AABB'), /Windows step/);
  assert.equal(await ca.isTrusted('AABB'), null);
});

test('the page can reach the app at all, and only through the named commands', () => {
  // Without the preload bridge `window.clinic` is undefined and the page renders nothing: a failure with no error in it.
  assert.match(preload, /contextBridge\.exposeInMainWorld\('clinic'/);
  // The bridge both app pages share: the certificate page's four channels, the address page's one (#1244), and one that only reports that the
  // page drew the line about an address repair (T029, 079 WP-06). Each is listed here like the rest because the rule is that a command appearing
  // on this bridge without a thought fails this case - the repair one carries no payload and can do nothing but let the shell write a marker it
  // would otherwise write before the page had drawn anything.
  const clinicBridge = preload.slice(preload.indexOf("exposeInMainWorld('clinic'"), preload.indexOf('});', preload.indexOf("exposeInMainWorld('clinic'")));
  const exposed = [...clinicBridge.matchAll(/ipcRenderer\.invoke\('([^']+)'\)/g)].map((match) => match[1]);
  assert.deepEqual(exposed, ['ca:report', 'ca:install', 'ca:remove', 'ca:open', 'shell:address-retry', 'shell:repair-notice-shown']);
  // The shell's own bridge: the menu, the clipboard and printing. Listed by name so a command added without a thought here fails.
  const shellBridge = preload.slice(preload.indexOf("exposeInMainWorld('shellMenu'"), preload.indexOf('});', preload.indexOf("exposeInMainWorld('shellMenu'")));
  // The channel is the first argument; a command that passes a payload after it is still a named command, not a generic one.
  const shellExposed = [...shellBridge.matchAll(/ipcRenderer\.invoke\('([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(shellExposed, ['shell:edit', 'shell:clipboard', 'shell:print']);
  // No generic invoke: the page cannot name a channel of its own.
  assert.doesNotMatch(preload, /ipcRenderer\.invoke\([^'"]/);
  // The one-way channel, in both directions. `send` is the page telling the window about focus and selection - the editing keys depend on it - and it
  // is the first channel here that is not a request, so it is pinned the same way: by name, and with no way to name one from the page.
  const sent = [...preload.matchAll(/ipcRenderer\.send\('([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(sent, ['shell:edit-state']);
  assert.doesNotMatch(preload, /ipcRenderer\.send\([^'"]/);
  // Nothing is pushed into the page: it asks, or it reports. A listener here would be a channel the window could drive the page with.
  const received = [...preload.matchAll(/ipcRenderer\.on\('([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(received, []);
  const handled = [...main.matchAll(/ipcMain\.handle\('([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(handled.sort(), ['ca:install', 'ca:open', 'ca:remove', 'ca:report', 'shell:address-retry', 'shell:clipboard', 'shell:edit', 'shell:print', 'shell:repair-notice-shown']);
  // And the receiving end of the one-way channel is pinned too, so a second `ipcMain.on` cannot appear without this failing.
  const listened = [...main.matchAll(/ipcMain\.on\('([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(listened, ['shell:edit-state']);
  // `ipcMain.handle` throws on a second registration and `createWindow` runs again on `activate`, so a handler registered in there kills the window on
  // the first reopen. Every handler is at module scope: the one inside a function body would be indented.
  assert.doesNotMatch(main, /^ {2}ipcMain\.handle\(/m);
  assert.match(page, /window\.clinic\?\./);
  assert.doesNotMatch(page, /__TAURI__/);
});

test('the window is one window, with no node in the page', () => {
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /nodeIntegration: false/);
  assert.match(main, /sandbox: true/);
  // Every new window is denied, and a navigation that is not the clinic's address is handed to the system browser instead.
  assert.match(main, /setWindowOpenHandler\(\(\{ url \}\) => \{[\s\S]*?action: 'deny'/);
  // A permission request with no handler is granted by Chromium, so the window would hand out a camera or a location without asking anyone.
  assert.match(main, /setPermissionRequestHandler\(\(_webContents, permission, callback\) => \{/);
  // The check handler defaults to granting, so a page could be told it has a camera the request handler refuses: the same list answers both.
  assert.match(main, /setPermissionCheckHandler\(\(_webContents, permission\) => PERMISSIONS\.includes\(permission\)\)/);
  assert.match(main, /const PERMISSIONS = \['clipboard-sanitized-write', 'fullscreen'\];/);
  assert.match(main, /callback\(PERMISSIONS\.includes\(permission\)\)/);
  // And the remove button addresses what the report named: one function, so the command on screen and the certificate deleted cannot differ.
  assert.match(main, /const thumbprint = ca\.removalThumbprint\(shown, record\);/);
  assert.match(main, /contents\.on\('will-navigate', guard\)/);
  assert.match(main, /contents\.on\('will-redirect', guard\)/);
});

test('the one hand-off sits inside the branch that allows it, and both ways out reach it', () => {
  // The window test can prove that no second window appears and that the window does not move; it cannot prove, on a machine with no browser,
  // that the address was handed over. So the hand-off is asserted where it is written, and asserted as a shape rather than as a statement order:
  //  - one call site, so there is one place to read;
  //  - the call is strictly inside `if (action === BROWSER) { ... }`, the branch that allows the hand-off;
  //  - both ways out of the window reach `leave`, and neither calls the opener itself.
  // Every *placement of the call* that would hand over what the rule refuses - above the branch, after it, in the dropped path, in an `else` - is
  // outside that block and fails here. A different *spelling* of the call is outside what any text rule sees: `shell['openExternal'](url)`, or a
  // helper hoisted inside the branch and called from the refusal path, both pass this test and hand `file://` over. That is a limit of the rule,
  // not a claim it makes.
  assert.equal([...main.matchAll(/shell\.openExternal\(/g)].length, 1, 'one call, so there is one place to read');

  const leave = main.slice(main.indexOf('function leave('), main.indexOf('function createWindow('));
  const branch = leave.indexOf('if (action === BROWSER)');
  const call = leave.indexOf('shell.openExternal(');
  assert.ok(branch !== -1, 'leave allows the hand-off in one named branch');
  assert.ok(call !== -1, 'the call is in leave');
  assert.ok(call > branch, 'the call is after the branch opens');

  // The end of that branch, by matching braces: the call has to be before it, so a call moved out of the branch cannot pass.
  const opening = leave.indexOf('{', branch);
  let depth = 0;
  let branchEnd = -1;
  for (let index = opening; index < leave.length; index += 1) {
    if (leave[index] === '{') depth += 1;
    else if (leave[index] === '}') {
      depth -= 1;
      if (depth === 0) {
        branchEnd = index;
        break;
      }
    }
  }
  assert.ok(branchEnd > branch, 'the branch closes');
  assert.ok(call < branchEnd, 'the hand-off is inside the branch that allows it');

  // Both ways out of the window reach it, and neither calls the opener itself.
  assert.match(main, /const guard = \(event, url\) => \{[\s\S]*?leave\(url, action\);/);
  assert.match(main, /setWindowOpenHandler\(\(\{ url \}\) => \{[\s\S]*?leave\(url, decide\(clinicAddress, url\)\);/);
  // One address, one spelling (#1244): which clinic this computer belongs to is resolved before a window exists, so the guard and the
  // window-open handler decide against `clinicAddress` rather than against the module constant `ADDRESS` this case used to name. A second
  // spelling here would be a second allow-list, so both are asserted to be the same identifier rather than merely "some name".
  const decided = [...main.matchAll(/decide\(([A-Za-z_$][\w$]*), url\)/g)].map((match) => match[1]);
  assert.deepEqual(decided, ['clinicAddress', 'clinicAddress'], 'both ways out of the window decide against the one address the shell resolved');
});

test('the only way to an install is the button', () => {
  const installs = [...page.matchAll(/call\('ca_install'\)/g)];
  assert.equal(installs.length, 1, 'the install command must appear once, so there is one place to read');
  // Preceded by the onclick that fires it - not by the load path, which is what a silent install would look like.
  const before = page.slice(0, installs[0].index);
  assert.match(before.slice(-40), /onclick="$/);
  // The page loads by asking what the state is, never by changing it.
  assert.match(page, /\n\s+call\('ca_report'\);\n\s+<\/script>/);
});

test('the fingerprint wraps inside its box instead of running off the window', () => {
  // The fingerprint is the page's whole security control, so the thing to compare has to be visible where it lies. A `nowrap` that reaches it -
  // through the shared `code` rule, which is how it got there once - pushes its tail past the right edge at the window's minimum width, and a
  // fingerprint someone transcribes from a sideways scroll is a fingerprint they get wrong.
  const rule = (selector) => [...page.matchAll(/([^{}]+)\{([^}]*)\}/g)].find(([, found]) => found.trim() === selector)?.[2] ?? '';
  const fingerprint = rule('.fingerprint');
  assert.match(fingerprint, /white-space:\s*normal/);
  assert.match(fingerprint, /word-break:\s*break-all/);
  // And the nowrap that inline code does need stays where it belongs: a file name in a sentence, and a command block.
  assert.doesNotMatch(rule('code,\n      .fingerprint'), /white-space:\s*nowrap/);
  assert.match(page, /p code,\n      li code \{\n        white-space: nowrap;/);
  assert.match(page, /code\.block \{[\s\S]*?white-space: nowrap;/);
});
