// 079 (#389): the built landing site, served the way a visitor gets it — the files `astro build` wrote, no dev server, no
// transform on the way. The spec against it is the only place the journey's animation runs: `landing/test/setup.ts` removes
// `Element.prototype.animate`, so every jsdom test starts each scene at its end state.
//
// Missing build is a failure, not a skip: this exits non-zero with a plain line, and Playwright's `webServer` then fails the
// run. A skipped test is exactly how the animated branch went unexercised in the first place.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..', 'landing', 'dist');
const port = Number(process.env.SITES_PORT ?? 4399);

const index = path.join(root, 'index.html');
if (!fs.existsSync(index)) {
  console.error(`the landing site is not built: ${index} is not there. Build it first (cd landing && npm run build) - this server will not serve an empty folder and the spec will not skip.`);
  process.exit(1);
}

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.webmanifest': 'application/manifest+json',
};

const server = http.createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  let file = path.join(root, decodeURIComponent(url.pathname));
  // Nothing may escape the build directory, and a directory asks for its index.
  if (!file.startsWith(root)) {
    response.writeHead(403).end('outside the build');
    return;
  }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) {
    // Astro writes `about/index.html` for `/about/`; the same for the journey's own page.
    const withIndex = path.join(file, 'index.html');
    if (fs.existsSync(withIndex)) file = withIndex;
    else {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end(`not in the build: ${url.pathname}`);
      return;
    }
  }
  const type = types[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(response);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`the built landing site: http://127.0.0.1:${port} from ${root}`);
});
