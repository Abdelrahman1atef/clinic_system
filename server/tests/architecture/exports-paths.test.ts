import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const yaml = require('js-yaml') as { safeLoad: (text: string) => unknown };

/**
 * #508: `exports.yml` runs only when a change can move a printed page, so a file that shapes a page and is missing from its list is a change nobody
 * measures. #506 patched the PDF renderer, moved eight documents, and triggered no run. The same was true of `utils/money.ts`, which writes every
 * amount on every invoice.
 *
 * The client files are not listed here: they are followed from the harness's own document builders, so a report that starts using a new file fails this
 * until the workflow names it.
 */
const root = path.resolve(__dirname, '../../..');
const workflow = yaml.safeLoad(fs.readFileSync(path.join(root, '.github/workflows/exports.yml'), 'utf8')) as {
  on: { pull_request: { paths: string[] }; push: { paths: string[] } };
};
const patterns = workflow.on.pull_request.paths;

/** GitHub's own rule: `**` crosses folders, `*` does not. */
const matches = (pattern: string, file: string): boolean => {
  const literal = (text: string) => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  const source = pattern.split('**').map((part) => part.split('*').map(literal).join('[^/]*')).join('.*');
  return new RegExp(`^${source}$`).test(file);
};
const triggers = (file: string): boolean => patterns.some((pattern) => matches(pattern, file));

/**
 * Reached by an import and not part of a page: `components/billing/cashCountText.ts` imports the cash-count API, which imports the network client. The
 * harness hands every document its data from a fixture and starts its own i18n.
 */
const NOT_ON_A_PAGE = ['client/src/api/**', 'client/src/i18n.ts', 'client/src/utils/reference.ts'];

const resolve = (from: string, specifier: string): string | undefined => {
  let base: string;
  if (specifier.startsWith('@client/')) base = path.join(root, 'client/src', specifier.slice('@client/'.length));
  else if (specifier.startsWith('.')) base = path.resolve(path.dirname(from), specifier);
  else return undefined;
  const found = ['', '.ts', '.tsx', '.mjs', '.json', '/index.ts', '/index.tsx'].map((end) => base + end).find((file) => fs.existsSync(file) && fs.statSync(file).isFile());
  if (!found) throw new Error(`${specifier}, imported by ${path.relative(root, from)}, is not a file this scan can follow`);
  return found;
};

/** Every repository file the documents are built from. A type-only import is erased by the transpile, as it is in the harness's bundle. */
const bundled = (): string[] => {
  const seen = new Set<string>();
  const follow = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    if (!/\.(tsx?|mjs)$/.test(file)) return;
    const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    });
    for (const { fileName } of ts.preProcessFile(outputText, true, true).importedFiles) {
      const next = resolve(file, fileName);
      if (next) follow(next);
    }
  };
  const groups = path.join(root, 'e2e/exports/build/groups');
  for (const file of fs.readdirSync(groups)) follow(path.join(groups, file));
  return [...seen].map((file) => path.relative(root, file).split(path.sep).join('/')).sort();
};

describe('the printed-pages workflow runs when a page can change (#508)', () => {
  it('uses one list for a pull request and for master', () => {
    expect(workflow.on.push.paths).toEqual(patterns);
  });

  it.each(['patches/@react-pdf+textkit+7.0.1.patch', 'package.json', 'package-lock.json'])('runs for %s, which decides the renderer every page is drawn with', (file) => {
    expect(fs.existsSync(path.join(root, file))).toBe(true);
    expect(triggers(file)).toBe(true);
  });

  it('runs for every client file a document is built from', () => {
    const files = bundled();
    // A scan that followed nothing would find nothing missing.
    expect(files).toEqual(expect.arrayContaining(['client/src/reports/ReportDocument.tsx', 'client/src/utils/money.ts']));
    expect(files.filter((file) => !triggers(file) && !NOT_ON_A_PAGE.some((pattern) => matches(pattern, file)))).toEqual([]);
  });
});
