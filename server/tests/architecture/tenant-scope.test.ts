import fs from 'fs';
import path from 'path';
import ts from 'typescript';
import { PLATFORM_SCOPE_ALLOWED } from './fixtures/platform-scope';

/**
 * 027 T017 (research R3, constitution 1.3.0, MVP v1.22 §25 P16): every exported repository function that takes an
 * organisation takes it as a REQUIRED argument. An optional, defaulted or nullable `organization_id` /
 * `organizationId` parameter is how a forgotten argument silently becomes "every organisation".
 */
const modulesDir = path.resolve(__dirname, '../../src/modules');
const ORGANIZATION_PARAMS = new Set(['organization_id', 'organizationId']);
const ALLOWED_SUFFIX = /(ForPlatform|ForJob)$/;

const repositoryFiles = (): string[] =>
  fs
    .readdirSync(modulesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) =>
      fs
        .readdirSync(path.join(modulesDir, entry.name))
        .filter((file) => file.endsWith('.repository.ts'))
        .map((file) => path.join(modulesDir, entry.name, file))
    );

interface Offender {
  file: string;
  name: string;
  reason: string;
}

const isExported = (node: ts.Node): boolean =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

const typeAllowsMissing = (type: ts.TypeNode | undefined): boolean => {
  if (!type) return false;
  if (type.kind === ts.SyntaxKind.UndefinedKeyword || type.kind === ts.SyntaxKind.NullKeyword) return true;
  if (ts.isLiteralTypeNode(type) && type.literal.kind === ts.SyntaxKind.NullKeyword) return true;
  if (ts.isUnionTypeNode(type)) return type.types.some(typeAllowsMissing);
  return false;
};

const looseParameter = (param: ts.ParameterDeclaration): string | null => {
  if (!ts.isIdentifier(param.name) || !ORGANIZATION_PARAMS.has(param.name.text)) return null;
  if (param.questionToken) return `${param.name.text} is optional`;
  if (param.initializer) return `${param.name.text} has a default`;
  if (typeAllowsMissing(param.type)) return `${param.name.text} may be undefined or null`;
  return null;
};

const scan = (file: string): Offender[] => {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const found: Offender[] = [];
  const relative = path.relative(modulesDir, file).replace(/\\/g, '/');
  const check = (name: string, fn: ts.SignatureDeclaration) => {
    for (const param of fn.parameters) {
      const reason = looseParameter(param);
      if (reason) found.push({ file: relative, name, reason });
    }
  };
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && isExported(statement) && statement.name) {
      check(statement.name.text, statement);
    } else if (ts.isVariableStatement(statement) && isExported(statement)) {
      for (const decl of statement.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        const init = decl.initializer;
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) check(decl.name.text, init);
      }
    }
  }
  return found;
};

describe('tenant scope (constitution 1.3.0)', () => {
  const all = repositoryFiles().flatMap(scan);
  const listed = new Set(PLATFORM_SCOPE_ALLOWED);

  it('scans the repositories', () => {
    expect(repositoryFiles().length).toBeGreaterThan(40);
  });

  it('has no exported repository function with an optional, defaulted or nullable organisation parameter', () => {
    const offenders = all
      .filter((o) => !(listed.has(o.name) && ALLOWED_SUFFIX.test(o.name)))
      .map((o) => `${o.file}: ${o.name} — ${o.reason}`);
    expect(offenders).toEqual([]);
  });

  it('allows an organisation-less function only under the ForPlatform / ForJob names listed in the fixture', () => {
    const badNames = PLATFORM_SCOPE_ALLOWED.filter((name) => !ALLOWED_SUFFIX.test(name));
    expect(badNames).toEqual([]);
  });

  it('lists nothing in the fixture that no longer exists', () => {
    const exported = new Set<string>();
    for (const file of repositoryFiles()) {
      const text = fs.readFileSync(file, 'utf8');
      for (const match of text.matchAll(/export (?:const|async function|function) (\w+)/g)) exported.add(match[1]);
    }
    expect(PLATFORM_SCOPE_ALLOWED.filter((name) => !exported.has(name))).toEqual([]);
  });
});
