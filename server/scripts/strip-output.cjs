// 079 (WP-02): the compiled server without the text only its authors need.
//
// `tsc` writes JavaScript a person can read: comments, indentation, one statement per line. That is right for a checkout and wrong for
// `Program Files`, where the file is a product rather than a working copy. The comments are the part that matters - they name the decisions
// behind a module, and one of them says in English what the entitlement resolver withholds on a local installation - and the indentation is
// the part that makes the tree read like somebody's source checkout.
//
// This pass removes comments and collapses indentation, in place. It does not move a file and does not rename a binding, because every path
// the installer, the recovery service, the update gate and the restore name by hand (`dist\server.js`, `dist\cli\db-roles.js`,
// `dist\cli\clinic-recovery.js`, ...) stays exactly where it is. A bundler and a minifier come later, if at all, and they do move files.
//
// It is safe because it is checked, not because it is careful. Every file is parsed before and after, and the two token lists must be
// identical - same kinds, same text, same order. Anything that differs puts the original file back and stops the build, so the only thing
// this can ever change is whitespace and comments.
//
// Three things it keeps on purpose:
//   - a comment that carries a licence or a preservation marker (`/*!`, `@license`, `@preserve`), verbatim, because a dependency's terms can
//     require the banner to travel with the file;
//   - the line terminator inside a block comment, as a line terminator and never as a space: a line break is what automatic semicolon
//     insertion reads, and this pass does not get to assume every statement already ends with `;`;
//   - any line that a multi-line token covers - a template literal, a continued string - because there the whitespace is content and not
//     layout. A stripped build that changed an Arabic message by four spaces would be a defect nobody would look for.
//
// No source map comment is removed because none is emitted: `server/tsconfig.json` sets no `sourceMap`, and the payload build deletes any
// `*.map` it finds as a second guard.
//
// `--check <directory>` answers the other question, without writing anything: is this tree already stripped? The payload build runs it over
// the `dist` it is about to copy, so a build that ran `tsc` alone cannot ship a clinic's installation with its comments in it. It is the same
// rule as the strip - one definition of "a comment that should not be here" - and not a marker file, which a later `tsc` would leave behind
// while overwriting the tree around it.
//
// Usage: node scripts/strip-output.cjs [directory]          strip, in place
//        node scripts/strip-output.cjs --check [directory]  report and exit 1 when the tree is not stripped
'use strict';

const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const CHECK = process.argv[2] === '--check';
const ROOT = path.resolve((CHECK ? process.argv[3] : process.argv[2]) || path.join(__dirname, '..', 'dist'));
const LEGAL_COMMENT = /^\/\*!|@license\b|@preserve\b/i;
const SPACE = new Set([' ', '\t', '\r', '\n', '\f', '\v', '\uFEFF']);

const parse = (text) => ts.createSourceFile('stripped.js', text, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS);

/**
 * The file's code tokens, in source order, comments excluded.
 *
 * `getChildren()` hands back JSDoc blocks as `JSDocComment` nodes and drops the other comments entirely, so what it reports as a leaf is
 * exactly the text that has to survive. Every comment this pass removes is found in the gaps between those tokens, where only trivia can
 * live: a `//` or `/*` there is a comment by construction, never a string and never a regular expression.
 */
const codeTokens = (text) => {
  const file = parse(text);
  const out = [];
  const visit = (node) => {
    // A JSDoc block is a node with children of its own, so it is skipped whole rather than descended into: its tags would otherwise be
    // counted as code, and how many of them there are follows the block's formatting rather than the program.
    if (node.kind === ts.SyntaxKind.JSDocComment) return;
    const children = node.getChildren(file);
    if (children.length === 0) {
      out.push({ kind: node.kind, start: node.getStart(file), end: node.end });
      return;
    }
    for (const child of children) visit(child);
  };
  visit(file);
  return out;
};

/** The trivia gaps between consecutive code tokens, plus the two ends of the file. */
const gapsOf = (text, tokens) => {
  const gaps = [];
  let at = 0;
  for (const token of tokens) {
    if (token.start > at) gaps.push({ from: at, to: token.start });
    at = Math.max(at, token.end);
  }
  if (at < text.length) gaps.push({ from: at, to: text.length });
  return gaps;
};

/** Every comment in a trivia gap, as offsets into the gap. `null` when the gap holds something this pass does not understand. */
const commentsInGap = (gap) => {
  const found = [];
  let i = 0;
  while (i < gap.length) {
    if (SPACE.has(gap[i])) { i += 1; continue; }
    if (gap.startsWith('//', i)) {
      const nl = gap.indexOf('\n', i);
      const end = nl === -1 ? gap.length : nl;
      found.push({ start: i, end, legal: LEGAL_COMMENT.test(gap.slice(i, end)) });
      i = end;
      continue;
    }
    if (gap.startsWith('/*', i)) {
      const close = gap.indexOf('*/', i + 2);
      const end = close === -1 ? gap.length : close + 2;
      found.push({ start: i, end, legal: LEGAL_COMMENT.test(gap.slice(i, end)) });
      i = end;
      continue;
    }
    // A gap holds nothing but whitespace and comments. Anything else means this pass has the model wrong for this file, so it leaves the
    // gap alone rather than guess; the token check after the write is what decides whether the result is still the same program.
    return null;
  }
  return found;
};

const isAloneOnLine = (text, start, end) => {
  let i = start - 1;
  while (i >= 0 && (text[i] === ' ' || text[i] === '\t')) i -= 1;
  if (i >= 0 && text[i] !== '\n') return false;
  let j = end;
  while (j < text.length && (text[j] === ' ' || text[j] === '\t')) j += 1;
  return j >= text.length || text[j] === '\n' || text[j] === '\r';
};

const applyEdits = (text, edits) => {
  if (edits.length === 0) return text;
  const sorted = [...edits].sort((a, b) => a.start - b.start);
  let out = '';
  let at = 0;
  for (const edit of sorted) {
    out += text.slice(at, edit.start) + edit.replacement;
    at = edit.end;
  }
  return out + text.slice(at);
};

const stripComments = (text, tokens) => {
  const edits = [];
  let removed = 0;
  for (const gap of gapsOf(text, tokens)) {
    const source = text.slice(gap.from, gap.to);
    const found = commentsInGap(source);
    if (found === null) continue;
    for (const comment of found) {
      if (comment.legal) continue;
      const start = gap.from + comment.start;
      const end = gap.from + comment.end;
      const body = text.slice(start, end);
      // A block comment with a line break in it keeps the line break: it is a line terminator to automatic semicolon insertion, and this
      // pass is not allowed to join two statements.
      const replacement = body.includes('\n') ? '\n' : (isAloneOnLine(text, start, end) ? '' : ' ');
      edits.push({ start, end, replacement, body });
      removed += 1;
    }
  }
  return { text: applyEdits(text, edits), removed, edited: edits };
};

/** The comments that stayed, so the whitespace pass can leave them exactly where they are. */
const legalRanges = (text, tokens) => {
  const ranges = [];
  for (const gap of gapsOf(text, tokens)) {
    const found = commentsInGap(text.slice(gap.from, gap.to));
    if (found === null) continue;
    for (const comment of found) if (comment.legal) ranges.push({ start: gap.from + comment.start, end: gap.from + comment.end });
  }
  return ranges;
};

/** Line starts, so an offset can become a line number without splitting the text first. */
const lineStartsOf = (text) => {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) if (text[i] === '\n') starts.push(i + 1);
  return starts;
};

const lineOf = (starts, offset) => {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
  }
  return lo;
};

/**
 * Collapses indentation, one line at a time, and drops the lines that are left empty.
 *
 * A line that a multi-line token covers is left alone: inside a template literal the leading spaces are the string's content. The line such
 * a token *ends* on keeps its leading whitespace for the same reason and loses only what follows the token.
 */
const stripWhitespace = (text, tokens, legal) => {
  const starts = lineStartsOf(text);
  const verbatim = new Set();
  const keepIndent = new Set();
  for (const token of tokens) {
    if (!text.slice(token.start, token.end).includes('\n')) continue;
    const first = lineOf(starts, token.start);
    const last = lineOf(starts, token.end);
    for (let line = first + 1; line <= last; line += 1) { verbatim.add(line); keepIndent.delete(line); }
    if (last > first) keepIndent.add(last);
  }
  for (const comment of legal) {
    const first = lineOf(starts, comment.start);
    const last = lineOf(starts, comment.end);
    for (let line = first; line <= last; line += 1) { verbatim.add(line); keepIndent.delete(line); }
  }

  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const out = [];
  for (const [i, original] of text.split(/\r?\n/).entries()) {
    if (verbatim.has(i)) { out.push(original); continue; }
    let line = original.replace(/[ \t]+$/, '');
    if (!keepIndent.has(i)) line = line.replace(/^[ \t]+/, '');
    if (line.trim() === '') continue;
    out.push(line);
  }
  return out.join(eol);
};

/** The program, as tokens: same kinds, same text, same order, or a sentence saying where it stopped being the same. */
const verify = (before, after) => {
  const left = codeTokens(before);
  const right = codeTokens(after);
  if (left.length !== right.length) return `token count changed from ${left.length} to ${right.length}`;
  for (let i = 0; i < left.length; i += 1) {
    const was = before.slice(left[i].start, left[i].end);
    const is = after.slice(right[i].start, right[i].end);
    if (left[i].kind !== right[i].kind || was !== is) return `token ${i} changed: ${JSON.stringify(was)} became ${JSON.stringify(is)}`;
  }
  return null;
};

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const full = path.join(dir, entry.name);
  if (entry.isDirectory()) return walk(full);
  return entry.isFile() && entry.name.endsWith('.js') ? [full] : [];
});

/** The files in a tree that still carry a comment this pass would remove. */
const unstripped = (dir) => {
  const found = [];
  for (const file of walk(dir)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const gap of gapsOf(text, codeTokens(text))) {
      const comments = commentsInGap(text.slice(gap.from, gap.to));
      if (comments === null) continue;
      if (comments.some((comment) => !comment.legal)) { found.push(path.relative(dir, file)); break; }
    }
  }
  return found;
};

const main = () => {
  if (!fs.existsSync(ROOT)) {
    console.error(`strip-output: ${ROOT} does not exist - build the server first (tsc)`);
    process.exitCode = 1;
    return;
  }
  if (CHECK) {
    const files = unstripped(ROOT);
    if (files.length > 0) {
      console.log(`strip-output --check: ${files.length} file(s) still carry a comment this pass would remove, so this tree was not built by \`npm run build\`:`);
      for (const file of files.slice(0, 20)) console.log('  ' + file);
      if (files.length > 20) console.log(`  ... and ${files.length - 20} more`);
      process.exitCode = 1;
      return;
    }
    console.log(`strip-output --check: ${ROOT} is stripped`);
    return;
  }
  const files = walk(ROOT);
  let bytesBefore = 0;
  let bytesAfter = 0;
  let commentLines = 0;
  let comments = 0;
  const failures = [];

  for (const file of files) {
    const before = fs.readFileSync(file, 'utf8');
    const commented = stripComments(before, codeTokens(before));
    const afterTokens = codeTokens(commented.text);
    const after = stripWhitespace(commented.text, afterTokens, legalRanges(commented.text, afterTokens));
    const problem = verify(before, after);
    if (problem) {
      failures.push(`${path.relative(ROOT, file)}: ${problem}`);
      continue;
    }
    if (after !== before) fs.writeFileSync(file, after);
    bytesBefore += Buffer.byteLength(before);
    bytesAfter += Buffer.byteLength(after);
    comments += commented.removed;
    // The lines that carried a removed comment: the number a reader means by "comment lines", and one the difference in line totals cannot
    // give, because the blank lines around a comment go with it.
    for (const edit of commented.edited) commentLines += edit.body.split('\n').length;
  }

  const mb = (bytes) => (bytes / (1024 * 1024)).toFixed(1);
  console.log(`stripped ${files.length} file(s): ${comments} comment(s) on ${commentLines} line(s) removed, ${mb(bytesBefore)} MB -> ${mb(bytesAfter)} MB`);
  if (failures.length > 0) {
    console.error('strip-output: this pass changed a token, so the file was left as it was and the build stops:');
    for (const failure of failures) console.error('  ' + failure);
    process.exitCode = 1;
  }
};

module.exports = { codeTokens, commentsInGap, gapsOf, stripComments, legalRanges, stripWhitespace, verify, unstripped, main };

if (require.main === module) main();
