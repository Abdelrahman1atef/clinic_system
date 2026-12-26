import fs from 'fs';
import path from 'path';

/**
 * 063 (MVP v1.63 §12 rule 43, plan.md, task T019): the clinic e-invoicing module's boundaries.
 *  - billing / invoice code reaches the module only through `shared/einvoice-hooks.ts`;
 *  - Prisma only in the repository;
 *  - the sealed key, secret boxes and the CSR never appear in a DTO (they are selected only by the `*Secrets` / signing-material reads);
 *  - the real ZATCA client is imported only by `shared/einvoicing` and the module;
 *  - the platform realm does not import the clinic module;
 *  - safe-use rule for the XML libraries: own documents only - no outside signature is verified with xml-crypto and no untrusted XML is parsed.
 */
const srcDir = path.resolve(__dirname, '../../src');
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));
const rel = (f: string) => path.relative(srcDir, f).replace(/\\/g, '/');
const all = files(srcDir).map((f) => ({ file: rel(f), text: fs.readFileSync(f, 'utf8') }));
const moduleFiles = all.filter((f) => f.file.startsWith('modules/clinic-einvoice/'));

describe('clinic e-invoicing architecture (063)', () => {
  it('the module exists with its layers', () => {
    for (const part of ['routes', 'controller', 'service', 'repository', 'validator', 'constants']) {
      expect(moduleFiles.map((f) => f.file)).toContain(`modules/clinic-einvoice/clinic-einvoice.${part}.ts`);
    }
  });

  it('billing and invoice modules never import the clinic module', () => {
    const offenders = all.filter((f) => /^modules\/(invoice|billing|payment|insurer-payment|billing-settings|service)\//.test(f.file) && /clinic-einvoice/.test(f.text)).map((f) => f.file);
    expect(offenders).toEqual([]);
  });

  it('the platform modules do not import the clinic module', () => {
    const offenders = all.filter((f) => /^modules\/platform-/.test(f.file) && /modules\/clinic-einvoice|\.\.\/clinic-einvoice/.test(f.text)).map((f) => f.file);
    expect(offenders).toEqual([]);
  });

  it('Prisma is used only in the repository', () => {
    const offenders = moduleFiles.filter((f) => !f.file.endsWith('.repository.ts') && /(?:bypass)?[Pp]risma\.[a-z]/.test(f.text)).map((f) => f.file);
    expect(offenders).toEqual([]);
  });

  it('the sealed key, secret boxes and the CSR are selected only by the secret reads', () => {
    const SECRET = /private_key_box|compliance_secret_box|production_secret_box|csr_pem/;
    const allowed = /^modules\/clinic-einvoice\/clinic-einvoice\.(repository|onboarding|documents)\.ts$/;
    const offenders = all.filter((f) => f.file.startsWith('modules/clinic-einvoice/') && SECRET.test(f.text) && !allowed.test(f.file)).map((f) => f.file);
    expect(offenders).toEqual([]);
    const repository = moduleFiles.find((f) => f.file.endsWith('.repository.ts'))!.text;
    const publicSelect = repository.slice(repository.indexOf('UNIT_PUBLIC_SELECT'), repository.indexOf('const LIVE'));
    expect(publicSelect).not.toMatch(SECRET);
  });

  it('the controller and service never return a unit row from a secret read', () => {
    for (const f of moduleFiles.filter((m) => /\.(controller|service)\.ts$/.test(m.file))) expect(f.text).not.toMatch(/findUnitSecrets|findSigningMaterialTx/);
  });

  it('the real ZATCA client is imported only inside shared/einvoicing and the module', () => {
    const offenders = all.filter((f) => /zatca-gateway/.test(f.text) && !/^shared\/einvoicing\//.test(f.file) && !f.file.startsWith('modules/clinic-einvoice/')).map((f) => f.file);
    expect(offenders).toEqual([]);
  });

  it('xml-crypto and the XML parser are used only for our own documents (safe-use rule)', () => {
    const users = all.filter((f) => /from 'xml-crypto'|from '@xmldom\/xmldom'/.test(f.text)).map((f) => f.file);
    for (const file of users) expect(file).toMatch(/^shared\/einvoicing\//);
    // no outside signature is verified and no request body is parsed as XML
    for (const f of all.filter((a) => /^modules\//.test(a.file))) expect(f.text).not.toMatch(/new DOMParser|SignedXml/);
  });
});
