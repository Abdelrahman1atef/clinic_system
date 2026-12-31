/**
 * A stand-in for the clinic's host, for one job: what a workstation's setup joins when there is no clinic to join.
 *
 * T029 (079 WP-06). `join-host.ps1` on the joining machine does four things - the exchange, the fingerprint check, the record, the trust step - and
 * three of them need a host on the other end. This is that host, and nothing more: it answers `POST /api/v1/devices/join` with an address and a
 * fingerprint, and serves the root at `/local-ca.crt`, which are the two things the real host hands out (`server/src/modules/device`).
 *
 * **The fingerprint is computed here, in Node, from the certificate this process serves** - `X509Certificate.fingerprint256`, which is the same
 * call the real host makes in `device.fingerprint.ts`. The product's own PowerShell computes the same value its own way (`Get-Fingerprint256` in
 * `join-lib.ps1`); a run that passes is two implementations agreeing, not one implementation agreeing with itself.
 *
 * `ANSWER_WITH=other` is the fault this whole step exists for: serve one root and name another. The join must refuse before it writes anything.
 *
 * Everything is read from the environment so the driver can start two of these without a command line: PORT, ADDRESS, PFX, PFX_PASSWORD, CA (a
 * PEM file), ANSWER_WITH (`served` or `other`), OTHER_CA (a PEM file), READY (a file written when it is listening), LOG (one line per request).
 */
import { createServer } from 'node:https';
import { X509Certificate } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const port = Number(process.env.PORT || 8443);
const address = process.env.ADDRESS || `https://clinic.local:${port}`;
const pfxPath = process.env.PFX;
const pfxPassword = process.env.PFX_PASSWORD || 'stand-in';
const caPath = process.env.CA;
const otherCaPath = process.env.OTHER_CA || '';
const answerWith = (process.env.ANSWER_WITH || 'served').toLowerCase();
const readyFile = process.env.READY;
const logFile = process.env.LOG;

if (!pfxPath || !caPath) {
  console.error('PFX and CA are required: this process serves the root it was given, and signs with the certificate in the PFX');
  process.exit(2);
}

const caPem = readFileSync(caPath, 'utf8');
const servedFingerprint = new X509Certificate(caPem).fingerprint256;
const namedFingerprint =
  answerWith === 'other' && otherCaPath ? new X509Certificate(readFileSync(otherCaPath, 'utf8')).fingerprint256 : servedFingerprint;

const log = (line) => {
  if (logFile) appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`);
};

const server = createServer({ pfx: readFileSync(pfxPath), passphrase: pfxPassword }, (req, res) => {
  log(`${req.method} ${req.url}`);

  if (req.method === 'GET' && req.url === '/local-ca.crt') {
    // The root, as the real host serves it from `deploy/Caddyfile`: a PEM block, which is what `trust-root.ps1` and `join-host.ps1` both parse.
    res.writeHead(200, { 'content-type': 'application/x-pem-file' });
    res.end(caPem);
    return;
  }

  if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/?'))) {
    // A page, because the shell opens the address the join recorded and something has to answer there. It carries the two markers the product's own
    // window spec looks for, so this stand-in can also be pointed at by `desktop/windows/window.spec.mjs` - but it is a stub, not the clinic: no
    // login, no data, nothing behind it.
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(
      '<!doctype html><html><head><meta charset="utf-8"><title>stand-in clinic</title></head><body>' +
        '<div id="clinic-page"><p id="served">served over https by the stand-in host</p></div>' +
        '</body></html>'
    );
    return;
  }

  if (req.method === 'POST' && req.url === '/api/v1/devices/join') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      log(`join body: ${body}`);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'success',
          message: 'the machine joined this clinic',
          data: {
            device: { id: 'dev-stand-in', name: 'stand-in', organization_id: 'org-stand-in' },
            address,
            fingerprint: namedFingerprint,
          },
        })
      );
    });
    return;
  }

  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ status: 'error', message: 'no such route on the stand-in host' }));
});

server.on('error', (error) => {
  console.error(`the stand-in host could not listen on ${port}: ${error.message}`);
  process.exit(1);
});

server.listen(port, '127.0.0.1', () => {
  log(`listening on ${port} as ${address}; serving ${servedFingerprint}, naming ${namedFingerprint}`);
  if (readyFile) writeFileSync(readyFile, `${address}\n${servedFingerprint}\n${namedFingerprint}\n`);
});

const stop = () => server.close(() => process.exit(0));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
