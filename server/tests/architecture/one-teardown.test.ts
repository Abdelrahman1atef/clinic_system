import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';

/**
 * #576, #620: every suite in a file shares one `prisma` client, and `disconnectDb` closes it. A teardown inside the first `describe` runs when that block
 * ends, so a later block that reads the database fails with "Connection is closed", which reads like a product fault. Such a file passes only while its later
 * blocks touch no database, and running it cannot tell: the jest run ends with `--forceExit`. So the place of the teardown is read from the source.
 */
const testsDir = path.resolve(__dirname, '..');

const filesUnder = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(full);
    return entry.name.endsWith('.test.ts') ? [full] : [];
  });

/** `describe`, `describe.each(...)(...)`, `it.skip` and the rest: the name the call starts with. */
const rootName = (node: ts.Expression): string => {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node) || ts.isCallExpression(node) || ts.isTaggedTemplateExpression(node)) {
    return rootName(ts.isTaggedTemplateExpression(node) ? node.tag : node.expression);
  }
  return '';
};
const RUNS_TESTS = new Set(['describe', 'it', 'test']);

/** What is wrong with where a file closes the client, one line per fault. */
const teardownFaults = (source: string): string[] => {
  const file = ts.createSourceFile('suite.test.ts', source, ts.ScriptTarget.Latest, true);
  const teardowns: ts.CallExpression[] = [];
  const blocks: ts.CallExpression[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isExpressionStatement(node.parent)) {
      const name = rootName(node.expression);
      if (name === 'afterAll' && /\bdisconnectDb\b/.test(node.getText(file))) teardowns.push(node);
      if (RUNS_TESTS.has(name)) blocks.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  const lineOf = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  const faults = teardowns.slice(1).map((node) => `line ${lineOf(node)}: a second teardown in one file`);
  for (const teardown of teardowns) {
    // The innermost block the teardown is inside: it runs when that one ends. At file level there is none, and it runs after everything.
    const around = blocks.filter((block) => block.pos <= teardown.pos && teardown.end <= block.end).pop();
    const after = around && blocks.find((block) => block.pos >= around.end);
    if (after) faults.push(`line ${lineOf(teardown)}: closes the client before the block at line ${lineOf(after)} runs`);
  }
  return faults;
};

describe('the shared database client is closed once, after every block (#620)', () => {
  it('no suite closes it while another block of the same file is still to run', () => {
    const files = filesUnder(testsDir).filter((file) => file !== __filename);
    const closing = files.filter((file) => /\bdisconnectDb\b/.test(fs.readFileSync(file, 'utf8')));
    // The scan has to be reading the suites: an empty list would pass the assertion below over nothing.
    expect(closing.length).toBeGreaterThan(400);
    const faults = closing.flatMap((file) =>
      teardownFaults(fs.readFileSync(file, 'utf8')).map((fault) => `${path.relative(testsDir, file).replace(/\\/g, '/')} ${fault}`));
    expect(faults).toEqual([]);
  });

  it.each([
    ['a teardown in the first of two blocks', `describe('a', () => { afterAll(disconnectDb); });\ndescribe('b', () => {});`, 1],
    ['the same, written as a function', `describe('a', () => { afterAll(async () => { await disconnectDb(); }); });\ndescribe.each([1])('b', () => {});`, 1],
    ['a block that closes it before a case at file level', `describe('a', () => { afterAll(disconnectDb); });\nit('b', () => {});`, 1],
    ['a nested teardown before a later file-level block', `describe('a', () => { describe('c', () => { afterAll(disconnectDb); }); });\ndescribe('b', () => {});`, 1],
    ['a nested teardown before its sibling', `describe('a', () => { describe('b', () => { afterAll(disconnectDb); }); describe('c', () => {}); });`, 1],
    ['two teardowns', `afterAll(disconnectDb);\ndescribe('a', () => { afterAll(disconnectDb); });`, 1],
    ['a teardown at file level', `afterAll(disconnectDb);\ndescribe('a', () => {});\ndescribe('b', () => {});`, 0],
    ['a teardown in the only block', `describe('a', () => { afterAll(disconnectDb); });`, 0],
    ['a teardown in the last block', `describe('a', () => {});\ndescribe('b', () => { afterAll(disconnectDb); });`, 0],
    ['an afterAll that closes nothing', `describe('a', () => { afterAll(clear); });\ndescribe('b', () => {});`, 0],
  ])('%s', (_name, source, count) => {
    expect(teardownFaults(source)).toHaveLength(count);
  });
});
