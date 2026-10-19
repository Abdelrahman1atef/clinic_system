// 031 (MVP v1.26 §26 G24, research R3): the registry and public plans the site is built from. Reads the public API;
// when it cannot be reached, copies the committed fallback (the starter registry and placeholder plans) and warns, so a
// build never fails for want of an API. The site changes only when it is rebuilt.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(here, '../src/data');
const target = path.join(dataDir, 'snapshot.json');
const fallback = path.join(dataDir, 'snapshot.fallback.json');
const api = (process.env.PUBLIC_API_URL || 'http://localhost:5000').replace(/\/$/, '');

const read = async (route) => {
  const res = await fetch(`${api}/api/public/${route}`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`${route}: HTTP ${res.status}`);
  return (await res.json()).data;
};

try {
  const [specialties, plans] = await Promise.all([read('specialties'), read('plans')]);
  fs.writeFileSync(target, `${JSON.stringify({ version: specialties.version, specialties, plans }, null, 2)}\n`);
  console.log(`snapshot: ${specialties.specialties.length} specialties, ${plans.plans.length} plans from ${api}`);
} catch (err) {
  fs.copyFileSync(fallback, target);
  console.warn(`snapshot: the public API at ${api} could not be read (${err.message}) — using the built-in fallback`);
}
