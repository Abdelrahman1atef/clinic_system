#!/usr/bin/env node
/**
 * One-off generator (NOT shipped, NOT imported by the app) for
 * client/src/components/dental/anatomical/toothSideShapes.ts — feature 016, research R1–R3.
 *
 * Reads the nine "measured" side-view tooth templates of ZoliQua/React-Advanced-Odontogram
 * (MIT, Copyright (c) 2026 Zoltán Dul), keeps only the layers the Advanced chart draws, strips every
 * style/fill/gradient/id, rounds numbers to one decimal and writes a deterministic TypeScript module.
 *
 * Usage:  node scripts/extract-side-teeth.mjs [--src <dir with 11.svg 12.svg …>] [--sha <commit>] [--out <file>]
 * Default source: jsDelivr mirror of the v2.5.0 tag (the tag is resolved to its commit SHA in the header).
 */
import { JSDOM } from 'jsdom';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'ZoliQua/React-Advanced-Odontogram';
const REF = 'v2.5.0';
// Resolved with `git ls-remote https://github.com/ZoliQua/React-Advanced-Odontogram v2.5.0`.
const DEFAULT_SHA = 'c8c7f6f6ab113c9bc3ef541190c73d9b22354ea6';
const CDN = `https://cdn.jsdelivr.net/gh/${REPO}@${REF}/src/assets/teeth-svgs/measured`;
const KEYS = ['11', '12', '13', '14', '15', '16', '17', '31', '46'];
const BUDGET = 160_000;

/**
 * Neck line (CEJ) height measured from the BOTTOM of each drawing — copied from upstream
 * src/anatomy/measured.ts (CEJ_Y), pinned to the same repository (MIT). cejY = viewBox height − CEJ_Y.
 */
const CEJ_Y = { 11: 40.8, 12: 37.8, 13: 38.1, 14: 37.2, 15: 34.6, 16: 37.7, 17: 38.3, 31: 35.6, 46: 32.9 };

// Which drawing draws which tooth (research R3).
const PERMANENT_MAP = {
  11: [11, 21], 12: [12, 22], 13: [13, 23, 33, 43], 14: [14, 24], 15: [15, 25, 34, 35, 44, 45],
  16: [16, 26], 17: [17, 18, 27, 28], 31: [31, 32, 41, 42], 46: [36, 37, 38, 46, 47, 48],
};
const DECIDUOUS_MAP = {
  11: [51, 61], 12: [52, 62], 13: [53, 63, 73, 83], 14: [54, 64], 15: [55, 65, 74, 75, 84, 85], 31: [71, 72, 81, 82],
};

/** Layer id → SideArt key. `[key, ids…]`; a layer may be a group (all descendant paths) or a single path. */
const OPTIONAL = {
  canal: ['endo-filling'],
  post: ['endo-metal-pin'],
  radix: ['tooth-radix'],
  lesion: ['granuloma-outside'],
  abscess: ['abscess'],
  rootCaries: ['caries-root'],
  calculus: ['calculus'],
  cap: ['zircon-crown'],
  veneer: ['zircon-veneer'],
  implant: ['implant-base'],
};

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const srcDir = opt('--src');
const sha = opt('--sha') ?? DEFAULT_SHA;
const here = dirname(fileURLToPath(import.meta.url));
const outFile = resolve(opt('--out') ?? join(here, '../src/components/dental/anatomical/toothSideShapes.ts'));

const fail = (message) => {
  console.error(`extract-side-teeth: ${message}`);
  process.exit(1);
};

const num = (n) => {
  const r = Math.round(n * 10) / 10;
  return Object.is(r, -0) ? '0' : String(r);
};
/** Round every number in a path `d` to one decimal (arc flags are 0/1 and survive). */
const roundD = (d) =>
  d
    .replace(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi, (m) => `${num(parseFloat(m))} `)
    .replace(/\s+/g, ' ')
    .replace(/ ?([MmLlHhVvCcSsQqTtAaZz]) ?/g, '$1')
    .replace(/ ?, ?/g, ',')
    .replace(/ -/g, '-')
    .trim();


/** Largest y and smallest y a path reaches (endpoints plus sampled curves) — the crown tip and the apex. */
function pathYExtent(d) {
  const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? [];
  let i = 0;
  let cmd = '';
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let min = Infinity;
  let max = -Infinity;
  const see = (py) => {
    if (py < min) min = py;
    if (py > max) max = py;
  };
  const next = () => parseFloat(tokens[i++]);
  const cubic = (p0, p1, p2, p3) => {
    for (let t = 0.125; t < 1; t += 0.125) {
      const u = 1 - t;
      see(u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3);
    }
  };
  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase();
    const up = cmd.toUpperCase();
    if (up === 'Z') {
      x = sx;
      y = sy;
      continue;
    }
    if (up === 'M' || up === 'L' || up === 'T') {
      const nx = next() + (rel ? x : 0);
      const ny = next() + (rel ? y : 0);
      x = nx;
      y = ny;
      if (up === 'M') {
        sx = x;
        sy = y;
        cmd = rel ? 'l' : 'L';
      }
    } else if (up === 'H') x = next() + (rel ? x : 0);
    else if (up === 'V') y = next() + (rel ? y : 0);
    else if (up === 'C') {
      const [x1, y1, x2, y2, x3, y3] = [next(), next(), next(), next(), next(), next()];
      const oy = rel ? y : 0;
      cubic(y, y1 + oy, y2 + oy, y3 + oy);
      y = y3 + oy;
      x = x3 + (rel ? x : 0);
      void x1;
      void x2;
    } else if (up === 'S' || up === 'Q') {
      const [, y1, , y2] = [next(), next(), next(), next()];
      const oy = rel ? y : 0;
      see(y1 + oy);
      y = y2 + oy;
    } else if (up === 'A') {
      for (let k = 0; k < 5; k += 1) next();
      const nx = next() + (rel ? x : 0);
      const ny = next() + (rel ? y : 0);
      x = nx;
      y = ny;
    } else i += 1;
    see(y);
  }
  return { min, max };
}

const pts = (attr) => (attr ?? '').trim().split(/[\s,]+/).map(Number);
const shapeToD = (el) => {
  const a = (n) => parseFloat(el.getAttribute(n) ?? '0');
  switch (el.tagName.toLowerCase()) {
    case 'path':
      return el.getAttribute('d');
    case 'polygon':
    case 'polyline': {
      const p = pts(el.getAttribute('points'));
      let d = '';
      for (let i = 0; i + 1 < p.length; i += 2) d += `${i === 0 ? 'M' : 'L'}${p[i]},${p[i + 1]}`;
      return el.tagName.toLowerCase() === 'polygon' ? `${d}Z` : d;
    }
    case 'rect': {
      const [x, y, w, h] = [a('x'), a('y'), a('width'), a('height')];
      return `M${x},${y}H${x + w}V${y + h}H${x}Z`;
    }
    case 'circle':
    case 'ellipse': {
      const cx = a('cx');
      const cy = a('cy');
      const rx = el.tagName.toLowerCase() === 'circle' ? a('r') : a('rx');
      const ry = el.tagName.toLowerCase() === 'circle' ? a('r') : a('ry');
      return `M${cx - rx},${cy}A${rx},${ry} 0 1 0 ${cx + rx},${cy}A${rx},${ry} 0 1 0 ${cx - rx},${cy}Z`;
    }
    case 'line':
      return `M${a('x1')},${a('y1')}L${a('x2')},${a('y2')}`;
    default:
      return null;
  }
};
const SHAPES = new Set(['path', 'polygon', 'polyline', 'rect', 'circle', 'ellipse', 'line']);

async function loadSvg(key) {
  if (srcDir) return readFileSync(join(srcDir, `${key}.svg`), 'utf8');
  const res = await fetch(`${CDN}/${key}.svg`);
  if (!res.ok) fail(`could not fetch ${key}.svg (${res.status})`);
  return res.text();
}

/** Shapes inside a layer id as `d` strings; fails when a transform sits on the layer, an ancestor, or a shape. */
function layerPaths(doc, id, key) {
  const root = doc.getElementById(id) ?? [...doc.querySelectorAll('[id]')].find((e) => e.getAttribute('id') === id);
  if (!root) return null;
  for (let e = root; e && e.tagName.toLowerCase() !== 'svg'; e = e.parentElement) {
    if (e.getAttribute('transform')) fail(`${key}.svg: layer "${id}" has a transform on ${e.tagName}#${e.getAttribute('id') ?? ''}`);
  }
  const shapes = SHAPES.has(root.tagName.toLowerCase()) ? [root] : [...root.querySelectorAll('*')].filter((e) => SHAPES.has(e.tagName.toLowerCase()));
  const out = [];
  for (const el of shapes) {
    if (el.getAttribute('transform')) fail(`${key}.svg: a shape inside "${id}" has a transform`);
    const d = shapeToD(el);
    if (d) out.push(roundD(d));
  }
  return out.length ? out : null;
}

const pulpIds = (doc, prefix) => {
  const ids = [prefix, `${prefix}-1`, `${prefix}-2`];
  return ids.filter((id) => doc.getElementById(id));
};
const firstPoint = (d) => {
  const m = /M\s*(-?[\d.]+)[ ,]?(-?[\d.]+)/.exec(d);
  return m ? [parseFloat(m[1]), parseFloat(m[2])] : null;
};

function buildArt(doc, key, kind) {
  const base = kind === 'primary' ? 'milktooth-base' : 'tooth-base';
  const pulpBase = kind === 'primary' ? 'milktooth-healthy-pulp' : 'tooth-healthy-pulp';
  const outline = layerPaths(doc, base, key);
  if (!outline) {
    if (kind === 'primary') return null;
    fail(`${key}.svg: required layer "${base}" is missing`);
  }
  const pulp = pulpIds(doc, pulpBase).flatMap((id) => layerPaths(doc, id, key) ?? []);
  if (pulp.length === 0) {
    if (kind === 'primary') return null;
    fail(`${key}.svg: required layer "${pulpBase}" is missing`);
  }
  const svg = doc.documentElement;
  const [, , w, h] = svg.getAttribute('viewBox').trim().split(/[\s,]+/).map(Number);
  const mesial = layerPaths(doc, 'caries-mesial', key);
  const distal = layerPaths(doc, 'caries-distal', key);
  const mp = mesial && firstPoint(mesial[0]);
  const dp = distal && firstPoint(distal[0]);
  const art = {
    width: Math.round(w * 10) / 10,
    height: Math.round(h * 10) / 10,
    cejY: Math.round((h - CEJ_Y[key]) * 10) / 10,
    tipY: Math.round(Math.min(h, Math.max(...outline.map((d) => pathYExtent(d).max))) * 10) / 10,
    mesialSign: mp && dp && mp[0] < dp[0] ? -1 : 1,
    outline: outline.join(' '),
    pulp,
  };
  // Optional layers only come with the permanent art (the milk-tooth art has its own outline/pulp only).
  if (kind === 'permanent') {
    for (const [prop, ids] of Object.entries(OPTIONAL)) {
      const found = ids.flatMap((id) => layerPaths(doc, id, key) ?? []);
      if (found.length) art[prop] = found;
    }
  }
  return art;
}

const templates = {};
const report = [];
for (const key of KEYS) {
  const doc = new JSDOM(await loadSvg(key), { contentType: 'image/svg+xml' }).window.document;
  const permanent = buildArt(doc, key, 'permanent');
  const primary = buildArt(doc, key, 'primary');
  templates[key] = primary ? { permanent, primary } : { permanent };
  report.push({ key, bytes: JSON.stringify(templates[key]).length, milk: Boolean(primary) });
}

const PROPS = ['width', 'height', 'cejY', 'tipY', 'mesialSign', 'outline', 'pulp', 'canal', 'post', 'radix', 'lesion', 'abscess', 'rootCaries', 'calculus', 'cap', 'veneer', 'implant'];
const lit = (v) => JSON.stringify(v);
const artLit = (art, indent) => {
  const pad = ' '.repeat(indent);
  const lines = PROPS.filter((p) => art[p] !== undefined).map((p) => `${pad}  ${p}: ${lit(art[p])},`);
  return `{\n${lines.join('\n')}\n${pad}}`;
};

const templateOf = {};
for (const [key, teeth] of Object.entries(PERMANENT_MAP)) teeth.forEach((n) => (templateOf[n] = key));
for (const [key, teeth] of Object.entries(DECIDUOUS_MAP)) teeth.forEach((n) => (templateOf[n] = key));
const sortedMap = Object.keys(templateOf).map(Number).sort((a, b) => a - b);

const header = `/*! @license MIT
 * Side-view tooth artwork derived from ${REPO} (${REF}, commit ${sha}),
 * Copyright (c) 2026 Zoltán Dul. Full licence text: /licenses/THIRD_PARTY_NOTICES.txt.
 * GENERATED by client/scripts/extract-side-teeth.mjs — do not edit by hand.
 */
`;

const out = `${header}
/** One side-view drawing in the template's own frame: an upper-right (quadrant 1) tooth, apex up, crown down. */
export interface SideArt {
  width: number;
  height: number;
  /** Neck line: the crown is y > cejY, the roots y < cejY. */
  cejY: number;
  /** The lowest point of the outline (the crown tip) — the occlusal edge the tooth is aligned on. */
  tipY: number;
  /** +1 when mesial faces +x in the template frame. */
  mesialSign: 1 | -1;
  outline: string;
  pulp: string[];
  canal?: string[];
  post?: string[];
  radix?: string[];
  lesion?: string[];
  abscess?: string[];
  rootCaries?: string[];
  calculus?: string[];
  cap?: string[];
  veneer?: string[];
  implant?: string[];
}

export type SideTemplateKey = ${KEYS.map((k) => `'${k}'`).join(' | ')};

export const SIDE_TEMPLATES: Record<SideTemplateKey, { permanent: SideArt; primary?: SideArt }> = {
${KEYS.map((key) => {
  const t = templates[key];
  return `  '${key}': {\n    permanent: ${artLit(t.permanent, 4)},${t.primary ? `\n    primary: ${artLit(t.primary, 4)},` : ''}\n  },`;
}).join('\n')}
};

/** FDI number of the drawn tooth → the template that draws it (research R3). */
export const SIDE_TEMPLATE_OF: Record<number, SideTemplateKey> = {
${sortedMap.map((n) => `  ${n}: '${templateOf[n]}',`).join('\n')}
};

/** A template without milk-tooth art draws a deciduous tooth as the permanent art scaled by this about the neck line. */
export const PRIMARY_FALLBACK_SCALE = 0.8;

export const SIDE_SOURCE = {
  repo: 'https://github.com/${REPO}',
  ref: '${REF}',
  sha: '${sha}',
  license: 'MIT',
  copyright: '© 2026 Zoltán Dul',
} as const;
`;

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, out);

const total = Buffer.byteLength(out);
console.log(`extract-side-teeth: wrote ${outFile}`);
for (const r of report) console.log(`  template ${r.key}: ${r.bytes} bytes${r.milk ? '' : ' — no milk-tooth art (scaled fallback)'}`);
console.log(`  total: ${total} bytes (budget ${BUDGET}); source ${REPO}@${REF} (${sha})`);
if (total > BUDGET) fail(`output is ${total} bytes, over the ${BUDGET}-byte budget`);
