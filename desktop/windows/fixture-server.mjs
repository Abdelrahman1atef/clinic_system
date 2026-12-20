/**
 * T021 / T029-01 (079 WP-27): the clinic's server, for the Windows proof.
 *
 * It answers two things and nothing else: the local authority's root at `/local-ca.crt`, which is what the shell reads with verification off and
 * what the installer's script installs, and one page at `/`, which is what the window must land on once this computer trusts that root. The
 * certificate is made by `window-proof.ps1` with openssl and passed in; this file never creates one, so what the shell fetches and what the store
 * holds are the same bytes by construction.
 *
 *   node fixture-server.mjs --cert cert.pem --key key.pem --port 8443
 */
import fs from 'node:fs';
import https from 'node:https';

const argument = (name) => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
};

const cert = fs.readFileSync(argument('cert'), 'utf8');
const key = fs.readFileSync(argument('key'), 'utf8');
const port = Number(argument('port'));

const page = `<!doctype html>
<html lang="ar" dir="rtl">
  <head><meta charset="utf-8" /><title>العيادة</title></head>
  <body>
    <main id="clinic-page">
      <h1>عيادة الاختبار</h1>
      <p id="served">This page is served over https by the proof's own server.</p>
    </main>
  </body>
</html>
`;

const server = https.createServer({ cert, key }, (request, response) => {
  const url = new URL(request.url, 'https://clinic.test');
  if (url.pathname === '/local-ca.crt') {
    // The same bytes under the labels a clinic's server might use. The installer's trust step has to read the certificate whatever the server calls
    // it - our fixture is not the only thing that will ever answer this request - so `?type=octet` and `?type=text` exist for the proof to read the
    // same certificate under three content types, and a helper that only works on this one has moved the guessing into the fixture.
    const label = url.searchParams.get('type');
    const contentType = label === 'octet' ? 'application/octet-stream' : label === 'text' ? 'text/plain' : 'application/x-pem-file';
    response.writeHead(200, { 'content-type': contentType });
    response.end(cert);
    return;
  }
  if (request.url === '/') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(page);
    return;
  }
  response.writeHead(404);
  response.end('not found');
});

server.listen(port, '127.0.0.1', () => {
  // The script waits for this line rather than sleeping: a server that did not start must fail the step, not the window test after it.
  process.stdout.write(`fixture listening on https://127.0.0.1:${port}\n`);
});
