import fs from 'fs';
import path from 'path';

/**
 * 079 (#1083): the payload's contract, against what the installation really takes out of the payload and what the build takes out of it first.
 *
 * `$required` in `install-host.ps1` is checked before the first step, so a payload missing one of those files is refused with nothing changed. A file the
 * installation needs and the list does not name is found missing half way through instead, on a clinic's machine. `windows-native.test.ts` holds the list
 * to every script that is loaded; these cases hold it to everything else that is named, and to the build. `test-preflight.ps1` then takes the files away.
 */
const ROOT = path.join(__dirname, '../../..');
const read = (file: string): string => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const all = (text: string, pattern: RegExp): string[] => [...text.matchAll(pattern)].map((match) => match[1]);
const quoted = (list: string): string[] => all(list, /'([^']+)'/g);

const installHost = read('deploy/windows/setup/install-host.ps1');
const listStart = installHost.indexOf('$required = @(');
const listEnd = installHost.indexOf('\n)', listStart);
const contract = all(installHost.slice(listStart, listEnd), /Path = '([^']+)'/g);

/** Every path in the payload that something on the installation's side names, by who names it. */
const named = (): Record<string, string[]> => {
  const nativeStack = read('deploy/windows/native/native-stack.ps1');
  const schema = read('deploy/windows/native/schema.ps1');
  const installer = read('desktop/installer/installer.nsh');
  const program = (files: string[]): string[] => files.map((file) => `server\\${file.replace(/\//g, '\\')}`);
  return {
    'install-host.ps1': all(installHost.slice(0, listStart) + installHost.slice(listEnd), /Join-Path \$PayloadRoot '([^']+)'/g),
    'native-stack.ps1, the tree': [
      ...all(nativeStack, /Join-Path \$script:RepoRoot '([^']+)'/g),
      ...all(nativeStack, /-ArgList @\('(deploy\/[^']+)'/g).map((file) => file.replace(/\//g, '\\')),
      ...all(nativeStack, /Join-Path \$ClientDist '([^'*]+)'/g).map((file) => `client\\dist\\${file}`),
    ],
    'native-stack.ps1, the program it copies': program([
      ...all(nativeStack, /Join-Path \$serverSource '([^']+)'/g),
      ...quoted(/foreach \(\$item in (@\([^)]*\))\) \{\n\s+\$from = Join-Path \$serverSource \$item/.exec(nativeStack)?.[1] ?? ''),
    ]),
    'native-stack.ps1, the binaries': [
      ...all(nativeStack, /@\{ Name = '[^']+'; File = '([^']+)'/g),
      ...all(nativeStack, /; Also = @\(([^)]*)\)/g).flatMap(quoted),
    ].map((file) => `bin\\${file}`),
    'schema.ps1': program([...all(schema, /Join-Path \$AppDir '([^']+)'/g), ...all(schema, /'(dist\/[^']+\.js)'/g)]),
    'install-recovery-service.ps1': program(all(read('deploy/windows/recovery/install-recovery-service.ps1'), /Join-Path \$BundleRoot '(dist\\[^']+)'/g)),
    'the recovery service': all(read('server/src/recovery/config.ts'), /'(?:deploy\/backup\/)?([a-z-]+\.(?:sh|mjs))'/g).map((file) => `deploy\\backup\\${file}`),
    'installer.nsh': [
      ...all(installer, /\$INSTDIR\\resources\\payload\\([\w.\\-]+\.\w+)/g).filter((file) => file !== 'install-host.ps1'),
      ...program(all(installer, /\$ClinicHost\\app\\(dist\\[\w.\\-]+\.js)/g)),
    ],
  };
};

/** What `build-payload.ps1` removes from the payload by name, and the name of any removal this cannot read. */
const removedByTheBuild = (): { removed: string[]; unread: string[] } => {
  const lines = read('deploy/windows/setup/build-payload.ps1').split('\n');
  const roots: Record<string, string> = { $payload: '', $gitTarget: 'git\\', $serverTarget: 'server\\' };
  // The payload before it is built, the download folder, and three sweeps by pattern: source maps and the test folders of the dependencies.
  const patterns = ['$payload', '$scratch', '$map.FullName', '$dir.FullName', '$file.FullName'];
  const removed: string[] = [];
  const unread: string[] = [];
  lines.forEach((line, at) => {
    const target = /^[^#]*Remove-Item -LiteralPath (\$[\w.]+)/.exec(line)?.[1];
    if (target === undefined || patterns.includes(target)) return;
    const before = lines.slice(0, at + 1).reverse();
    const assigned = before.map((text) => /^\s*(\$\w+) = Join-Path (\$\w+) (.+)$/.exec(text)).find((match) => match?.[1] === target);
    const [literal, prefix, variable] = /^'([^']+)'$|^(?:\('([^']+)' \+ )?(\$\w+)\)?$/.exec(assigned?.[3] ?? '')?.slice(1) ?? [];
    const loop = before.map((text) => /foreach \((\$\w+) in (@\([^)]*\))\)/.exec(text)).find((match) => match?.[1] === variable);
    const files = literal !== undefined ? [literal] : quoted(loop?.[2] ?? '').map((file) => (prefix ?? '') + file);
    if (assigned == null || !(assigned[2] in roots) || files.length === 0) unread.push(`${at + 1}: ${line.trim()}`);
    else removed.push(...files.map((file) => roots[assigned[2]] + file));
  });
  return { removed, unread };
};

describe('the contract the payload is checked against before anything is installed', () => {
  it('names every file the installation takes out of the payload', () => {
    const sources = named();
    // A pattern that stops matching would otherwise read as a source that names nothing.
    expect(Object.entries(sources).filter(([, files]) => files.length === 0)).toEqual([]);
    const missing = Object.entries(sources).flatMap(([source, files]) =>
      [...new Set(files)]
        // A folder is held by any file of its own: the preflight looks for files, and an empty folder is not worth finding.
        .filter((file) => !contract.includes(file) && !contract.some((held) => held.startsWith(`${file}\\`)))
        .map((file) => `${file} (${source})`),
    );
    expect(missing).toEqual([]);
  });

  it('names nothing the build removes', () => {
    const { removed, unread } = removedByTheBuild();
    expect(unread).toEqual([]);
    expect(removed).toEqual(expect.arrayContaining(['deploy\\windows\\setup\\build-payload.ps1', 'deploy\\windows\\setup\\sharp-prune.ps1', 'git\\mingw64', 'server\\package-lock.json']));
    expect(contract.filter((file) => removed.some((gone) => file === gone || file.startsWith(`${gone}\\`)))).toEqual([]);
    expect(contract.filter((file) => /\.map$|\\(tests?|__tests__)\\/.test(file))).toEqual([]);
  });

  it('names only files this repository has or builds', () => {
    // What comes from somewhere else: the pinned downloads, the web build, the dependencies, and the record the build writes.
    const elsewhere = /^(bin|git|node|client\\dist|server\\node_modules)\\|^manifest\.json$/;
    const source = (file: string): string =>
      file.replace(/\\/g, '/').replace(/^server\/dist\/(.+)\.js$/, 'server/src/$1.ts');
    expect(contract.filter((file) => !elsewhere.test(file) && !fs.existsSync(path.join(ROOT, source(file))))).toEqual([]);
  });

  it('is taken apart one file at a time in the setup lane, with each defect put back', () => {
    const lane = read('.github/workflows/windows-setup.yml');
    const mutants = quoted(/ValidateSet\(([^)]*)\)\]\[string\]\$Mutant/.exec(read('deploy/windows/setup/test-preflight.ps1'))?.[1] ?? '');
    expect(mutants.length).toBeGreaterThan(0);
    expect(lane).toMatch(/-File deploy\\windows\\setup\\test-preflight\.ps1\n/);
    expect(lane).toContain(`foreach ($mutant in @(${mutants.map((mutant) => `'${mutant}'`).join(', ')})) {\n            powershell -NoProfile -ExecutionPolicy Bypass -File deploy\\windows\\setup\\test-preflight.ps1 -ProveItBites -Mutant $mutant`);
  });

  it('names each file once', () => {
    expect(contract.filter((file, at) => contract.indexOf(file) !== at)).toEqual([]);
  });
});
