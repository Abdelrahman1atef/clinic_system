import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const repo = path.resolve(import.meta.dirname, '..', '..');
const strip = require(path.join(repo, 'server', 'scripts', 'strip-output.cjs'));
const script = path.join(repo, 'server', 'scripts', 'strip-output.cjs');

/**
 * 079 (WP-02): the strip that keeps a clinic's installation from being a readable checkout, and the three things it must never change.
 *
 * The token check inside the script proves that the program is the same program. It cannot prove the two rules that are about text rather
 * than tokens - a licence banner that has to survive, and a line terminator inside a comment that automatic semicolon insertion reads - and
 * it cannot notice a template literal whose interior whitespace moved, because that *is* a token change but only if something compares the
 * token's text, which the guard does and a hand-run does not. So the corpus below is the part of the net the guard cannot be.
 *
 * Every case builds its source, strips it, writes the result and then *runs* it: an assertion about the text is worth what the program that
 * comes out of it does.
 */
const stripText = (source) => {
  const commented = strip.stripComments(source, strip.codeTokens(source));
  const tokens = strip.codeTokens(commented.text);
  return strip.stripWhitespace(commented.text, tokens, strip.legalRanges(commented.text, tokens));
};

/** Strips a source, writes it to a file of its own and loads it, so the case asserts what the stripped program does. */
const run = (source) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-'));
  const file = path.join(dir, 'corpus.js');
  const stripped = stripText(source);
  fs.writeFileSync(file, stripped);
  return { stripped, file, loaded: require(file) };
};

test('a licence banner survives, verbatim, and an ordinary comment does not', () => {
  const source = [
    '/*! Acme UI v1.2.3 - (c) Acme, all rights reserved */',
    '/** @license MIT - a dependency whose terms require the notice */',
    '/* @preserve keep this one too */',
    '// an ordinary comment, which goes',
    'const a = 1;',
    'module.exports = { a };',
  ].join('\n');
  const { stripped, loaded } = run(source);
  assert.match(stripped, /\/\*! Acme UI v1\.2\.3 - \(c\) Acme, all rights reserved \*\//);
  assert.match(stripped, /@license MIT/);
  assert.match(stripped, /@preserve keep this one too/);
  assert.doesNotMatch(stripped, /an ordinary comment/, 'the comment the rule exists for is gone');
  assert.equal(loaded.a, 1);
});

test('a line break inside a block comment still ends a return', () => {
  // This is the rule token identity cannot cover: replacing the comment with a space leaves every token where it was and changes what the
  // function returns, because a line terminator inside a comment counts for automatic semicolon insertion.
  const source = ['function f() {', '  return /* a', '  b */ 1;', '}', 'module.exports = { f };'].join('\n');
  const { loaded, stripped } = run(source);
  assert.equal(loaded.f(), undefined, 'the line terminator inside the comment is what makes this undefined');
  assert.match(stripped, /return/, 'the statement is still there');
});

test('a template literal keeps its own whitespace, byte for byte', () => {
  const message = 'مرحبا\n  بكم في\n    العيادة';
  const source = 'const message = `مرحبا\n  بكم في\n    العيادة`;\nmodule.exports = { message };\n';
  const { loaded, stripped } = run(source);
  assert.equal(loaded.message, message, 'the indentation inside a template is content, and an Arabic message is where that shows');
  assert.ok(stripped.includes('  بكم في'), 'the interior indentation is still in the file');
  assert.ok(stripped.includes('    العيادة'));
});

test('a regular expression and a string that look like comments are left alone', () => {
  const source = [
    "const re = /a\\/\\/b/;",
    "const s = '/* not a comment */';",
    'const t = "// not a comment";',
    'module.exports = { re, s, t };',
  ].join('\n');
  const { stripped, loaded } = run(source);
  assert.equal(loaded.re.test('a//b'), true);
  assert.equal(loaded.s, '/* not a comment */');
  assert.equal(loaded.t, '// not a comment');
  assert.ok(stripped.includes('/* not a comment */'));
});

test('the guard refuses an output that is not the same program', () => {
  const source = 'const a = 1;\nmodule.exports = { a };\n';
  assert.equal(strip.verify(source, stripText(source)), null, 'a stripped file is the same program');
  assert.match(strip.verify(source, 'const a = 2;\nmodule.exports = { a };\n'), /token \d+ changed: "1" became "2"/);
  assert.match(strip.verify(source, 'module.exports = { a };\n'), /token count changed from \d+ to \d+/);
});

test('the guard catches a template literal whose interior was touched', () => {
  // The case the multi-line exception exists for: if the whitespace pass ever reached inside the literal, the token's own text changes and
  // the guard is what stops the build - so the exception is covered even though a hand-check would call it "only whitespace".
  const source = 'const m = `a\n  b`;\n';
  assert.match(strip.verify(source, 'const m = `a\n b`;\n'), /changed/);
});

test('a second pass changes nothing, and CRLF survives the first', () => {
  const source = '// gone\r\nconst t = `x\r\n  y`;\r\nmodule.exports = { t };\r\n';
  const once = stripText(source);
  assert.ok(once.includes('\r\n'), 'the file keeps the line endings it was written with');
  assert.ok(!once.includes('// gone'));
  assert.equal(stripText(once), once, 'stripping a stripped tree is a no-op');
});

test('--check refuses a tree that was never stripped, and passes one that was', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-check-'));
  fs.writeFileSync(path.join(dir, 'a.js'), '// a comment\nconst a = 1;\nmodule.exports = { a };\n');
  const before = spawnSync(process.execPath, [script, '--check', dir], { encoding: 'utf8' });
  assert.equal(before.status, 1, 'an unstripped tree is refused');
  assert.match(before.stdout, /not built by/);
  assert.match(before.stdout, /a\.js/, 'the file is named, so the person can look at it');
  const stripped = spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
  assert.equal(stripped.status, 0);
  const after = spawnSync(process.execPath, [script, '--check', dir], { encoding: 'utf8' });
  assert.equal(after.status, 0, 'the same tree passes once it has been through the strip');
  assert.match(after.stdout, /is stripped/);
});
