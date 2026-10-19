// 031 (MVP v1.26 §26 G24; LANDING §14; research R17): the claims guardrail — the built site must not promise what the
// product cannot back. Scans every built HTML page (text only, scripts and styles removed) for the forbidden phrases in
// English and Arabic; a block marked `data-claims-ok` (e.g. an answer explaining what is *not* supported) is skipped.
// Usage: node scripts/check-claims.mjs <dist-dir>
import fs from 'node:fs';
import path from 'node:path';

export const FORBIDDEN = [
  // e-invoicing and national integrations not built
  /\bZATCA\b/i, /\bFatoora\b/i, /\bNPHIES\b/i, /e-?invoic(e|ing) (certified|compliant|approved)/i,
  /فاتورة إلكترونية معتمدة/, /الفوترة الإلكترونية المعتمدة/, /\bنفيس\b/, /هيئة الزكاة/,
  // certifications never obtained
  /\bHIPAA\b/i, /\bISO ?27001\b/i, /\bSOC ?2\b/i,
  // product capabilities that do not exist
  /\bAI[- ]?(powered )?diagnos/i, /تشخيص بالذكاء الاصطناعي/,
  /\bmobile apps?\b/i, /\b(iOS|Android) app\b/i, /تطبيق (جوال|الجوال|للجوال)/,
  /\bworks offline\b/i, /\boffline mode\b/i, /بدون إنترنت/, /دون اتصال بالإنترنت/,
  /\bHijri\b/i, /التقويم الهجري/, /التاريخ الهجري/,
  /\bonline (patient )?payments?\b/i, /الدفع الإلكتروني للمرضى/,
  /\b(lab|laboratory|pharmacy|radiology) integration/i, /ربط (المختبر|الصيدلية|الأشعة)/,
  // hosting country is decision D3
  /\bhosted in (Saudi|KSA|the Kingdom|Riyadh|Jeddah)/i, /مستضافة? (في|داخل) (السعودية|المملكة)/,
  // setup-time promise before it is measured
  /\bset ?up in (\d+ )?minutes\b/i,
];

const textOf = (html) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<([a-z0-9]+)[^>]*\bdata-claims-ok\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/\s+/g, ' ');

export const findClaims = (dir) => {
  const hits = [];
  const walk = (folder) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.html')) {
        const text = textOf(fs.readFileSync(full, 'utf8'));
        for (const pattern of FORBIDDEN) {
          const match = text.match(pattern);
          if (match) hits.push(`${path.relative(dir, full)}: "${match[0]}"`);
        }
      }
    }
  };
  walk(dir);
  return hits;
};

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isMain) {
  const dir = path.resolve(process.argv[2] || 'dist');
  const hits = findClaims(dir);
  if (hits.length) {
    console.error(`check-claims: ${hits.length} forbidden claim(s) on the site (LANDING §14):\n  ${hits.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`check-claims: no forbidden claim in ${path.relative(process.cwd(), dir) || dir}`);
}
