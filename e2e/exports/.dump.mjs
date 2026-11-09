import { readFileSync } from 'node:fs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
const [file, needle] = process.argv.slice(2);
const doc = await getDocument({ data: new Uint8Array(readFileSync(file)), useSystemFonts: false, verbosity: 0 }).promise;
for (let n = 1; n <= doc.numPages; n++) {
  const c = await (await doc.getPage(n)).getTextContent();
  const rows = {};
  for (const i of c.items) { if (!i.str) continue; const y = Math.round(i.transform[5]/3); (rows[y] ??= []).push([Math.round(i.transform[4]), i.str]); }
  for (const y of Object.keys(rows).sort((a,b)=>b-a)) {
    const line = rows[y].sort((a,b)=>a[0]-b[0]).map(r=>`${r[0]}:${r[1]}`).join(' | ');
    if (!needle || line.includes(needle)) console.log(`p${n} ${line}`);
  }
}
