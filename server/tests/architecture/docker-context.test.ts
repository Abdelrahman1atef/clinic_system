import fs from 'fs';
import path from 'path';

/**
 * 043 (audit 2026-10-25 BKP-01): every file a Dockerfile copies must reach the build. The root `.dockerignore` (027)
 * leaves `server/` out of the web image, but the backup image is built from the same root context and copies
 * `server/…` — so it could not be built at all, and no backup ever ran. BuildKit reads `<Dockerfile>.dockerignore`
 * beside a Dockerfile instead of the context's `.dockerignore`; this test applies the same rule and Docker's pattern
 * matching (moby/patternmatcher: Go `filepath.Match` globs, `**`, `!` exceptions, a match on a parent directory
 * counts, the last matching line wins) to every `COPY` of every image the compose files build. It also keeps `.env`
 * files out of every copied folder.
 *
 * js-yaml ships with Jest (istanbul's config loader); it is read here only to parse compose files — no runtime use.
 */
const yaml = require('js-yaml') as { safeLoad: (text: string) => unknown };

/**
 * #40: `!override` is Compose's own YAML tag, not YAML, and js-yaml refuses any tag it does not know - so
 * `deploy/compose.e2e.yaml`'s `ports: !override` did not fail an assertion here: the suite failed to run at all ("unknown
 * tag !<!override> at line 36"), and the shard reported every other suite green.
 *
 * Exactly one tag is removed, and only because of where it sits: `services.web.ports` in `compose.e2e.yaml`, a key this file
 * never reads (it walks `services.*.build`, and no `build:` key is tagged in either file). `!reset` is deliberately NOT
 * stripped - it can null a key, so a file carrying it has to be read by a person before a guard can claim what Compose would
 * see - and any other tag fails loudly here rather than being quietly dropped.
 *
 * #72: a tag can only start a node, so the scan only looks where a node can start - after `key:`, after a sequence `-`, after
 * a `---` marker, at the start of a line, or after a flow `[`, `{` or `,`. Scanning for `!name` anywhere found `# we do not
 * use !reset here` and `command: "echo !reset"`, and blamed the file for a tag it does not carry. The failure direction is
 * unchanged: a tag where a node starts still throws, and js-yaml would refuse an unknown one even if this scan missed it.
 */
const stripTrailingComment = (line: string): string => {
  let quoted: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === quoted) quoted = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quoted = ch;
      continue;
    }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
};

/** Where a YAML node can start. A `!name` anywhere else is text, not a tag. */
const TAG_AT_NODE_START = /(?:^|:\s+|-\s+|^---\s+|[\[{,]\s*)!([A-Za-z][\w-]*)/;

export const stripComposeOverride = (text: string, file: string): string => {
  const stripped = text.replace(/(:|^---|^)\s*!override\b[ \t]*/gm, '$1');
  // Scan the code, not the comments: a `#` line that mentions a tag is prose, and js-yaml never sees it.
  const code = stripped
    .split('\n')
    .map(stripTrailingComment)
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
  const leftover = TAG_AT_NODE_START.exec(code);
  if (leftover) {
    throw new Error(
      `${file} carries the YAML tag !${leftover[1]}, which this guard does not model. A tag can change the keys the ` +
        'guard reads (for example `!reset` nulls a key), so it must be handled here deliberately rather than stripped.',
    );
  }
  return stripped;
};

const repoRoot = path.resolve(__dirname, '../../..');
const COMPOSE_FILES = ['deploy/compose.yaml', 'deploy/compose.e2e.yaml'];

type Pattern = { regex: RegExp; exclusion: boolean };

const globToRegex = (glob: string): RegExp => {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') i++;
        out += i + 1 >= glob.length ? '.*' : '(.*/)?';
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else if (ch === '\\' && i + 1 < glob.length) {
      out += `\\${glob[++i]}`;
    } else if (ch === '[') {
      const end = glob.indexOf(']', i);
      out += end > i ? glob.slice(i, end + 1) : '\\[';
      if (end > i) i = end;
    } else {
      out += /[.+()|{}^$]/.test(ch) ? `\\${ch}` : ch;
    }
  }
  return new RegExp(`^${out}$`);
};

const parsePatterns = (text: string): Pattern[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const exclusion = line.startsWith('!');
      const body = path.posix.normalize((exclusion ? line.slice(1) : line).trim()).replace(/^\/+/, '').replace(/\/+$/, '');
      return { regex: globToRegex(body), exclusion };
    });

const readPatterns = (file: string | null): Pattern[] => (file ? parsePatterns(fs.readFileSync(file, 'utf8')) : []);

/** True when `file` (relative to the context, forward slashes) is left out of the build context. */
const isIgnored = (patterns: Pattern[], file: string): boolean => {
  const parts = file.split('/');
  const candidates = parts.map((_, i) => parts.slice(0, i + 1).join('/'));
  let ignored = false;
  for (const pattern of patterns) {
    if (candidates.some((candidate) => pattern.regex.test(candidate))) ignored = !pattern.exclusion;
  }
  return ignored;
};

type Build = { service: string; composeFile: string; context: string; dockerfile: string };

const builds = (): Build[] => {
  const found: Build[] = [];
  for (const composeFile of COMPOSE_FILES) {
    const doc = yaml.safeLoad(stripComposeOverride(fs.readFileSync(path.join(repoRoot, composeFile), 'utf8'), composeFile)) as {
      services?: Record<string, { build?: string | { context?: string; dockerfile?: string } }>;
    };
    for (const [service, definition] of Object.entries(doc.services ?? {})) {
      const build = definition?.build;
      if (!build) continue;
      const contextRel = typeof build === 'string' ? build : (build.context ?? '.');
      const context = path.resolve(repoRoot, path.dirname(composeFile), contextRel);
      const dockerfile = path.resolve(context, typeof build === 'string' ? 'Dockerfile' : (build.dockerfile ?? 'Dockerfile'));
      found.push({ service, composeFile, context, dockerfile });
    }
  }
  return found;
};

/** The source paths of every `COPY` that reads the build context (not `--from=` another stage). */
const copySources = (dockerfile: string): string[] => {
  const lines = fs.readFileSync(dockerfile, 'utf8').replace(/\\\r?\n/g, ' ').split(/\r?\n/);
  const sources: string[] = [];
  for (const line of lines) {
    const match = /^\s*(COPY|ADD)\s+(.*)$/i.exec(line);
    if (!match) continue;
    const args = match[2].trim().split(/\s+/);
    if (args.some((arg) => arg.startsWith('--from='))) continue;
    const operands = args.filter((arg) => !arg.startsWith('--'));
    sources.push(...operands.slice(0, -1));
  }
  return sources;
};

const ignoreFileFor = (build: Build): string | null => {
  const beside = `${build.dockerfile}.dockerignore`;
  if (fs.existsSync(beside)) return beside;
  const inContext = path.join(build.context, '.dockerignore');
  return fs.existsSync(inContext) ? inContext : null;
};

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'coverage']);

/** The first file under `dir` (relative to the context) that the ignore patterns keep, or null. */
const firstKeptFile = (context: string, dir: string, patterns: Pattern[]): string | null => {
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop() as string;
    for (const entry of fs.readdirSync(path.join(context, current), { withFileTypes: true })) {
      const rel = path.posix.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) stack.push(rel);
      } else if (!isIgnored(patterns, rel)) {
        return rel;
      }
    }
  }
  return null;
};

const cases = builds().map((build) => [
  `${build.service} (${path.relative(repoRoot, build.dockerfile).split(path.sep).join('/')})`,
  build,
]) as [string, Build][];

describe('docker build contexts (043, audit BKP-01)', () => {
  it('finds the api, web and backup image builds in the compose files', () => {
    const services = new Set(cases.map(([, build]) => build.service));
    for (const name of ['api', 'web', 'backup']) expect(services).toContain(name);
  });

  it.each(cases)('%s: every COPY source exists and survives the ignore file that applies', (_name, build) => {
    const ignoreFile = ignoreFileFor(build);
    const patterns = readPatterns(ignoreFile);
    const lost: string[] = [];
    for (const source of copySources(build.dockerfile)) {
      const rel = path.posix.normalize(source).replace(/^\.\/?/, '').replace(/\/+$/, '');
      const absolute = path.join(build.context, rel);
      if (!fs.existsSync(absolute)) {
        lost.push(`${source} (does not exist in the context)`);
        continue;
      }
      if (rel === '' || rel === '.') continue;
      if (isIgnored(patterns, rel)) {
        lost.push(`${source} (excluded by ${ignoreFile ? path.relative(repoRoot, ignoreFile) : 'nothing'})`);
        continue;
      }
      if (fs.statSync(absolute).isDirectory() && !firstKeptFile(build.context, rel, patterns)) {
        lost.push(`${source} (every file inside is excluded)`);
      }
    }
    expect(lost).toEqual([]);
  });

  it.each(cases)('%s: no copied folder brings a .env file into the image', (_name, build) => {
    const ignoreFile = ignoreFileFor(build);
    const patterns = readPatterns(ignoreFile);
    const leaks: string[] = [];
    for (const source of copySources(build.dockerfile)) {
      const rel = path.posix.normalize(source).replace(/^\.\/?/, '').replace(/\/+$/, '');
      const absolute = path.join(build.context, rel);
      if (!fs.existsSync(absolute) || !fs.statSync(absolute).isDirectory()) continue;
      for (const name of ['.env', '.env.local', '.env.production', '.env.test']) {
        const candidate = rel === '' || rel === '.' ? name : `${rel}/${name}`;
        if (!isIgnored(patterns, candidate)) leaks.push(candidate);
      }
    }
    expect(leaks).toEqual([]);
  });

  it('matches like Docker: a parent directory match excludes its files, the last matching line wins', () => {
    const patterns = parsePatterns(['server/', '**/node_modules', '*', '!server/src', 'server/src/**/*.test.ts'].join('\n'));
    expect(isIgnored(patterns, 'server/package.json')).toBe(true);
    expect(isIgnored(patterns, 'server/src/app.ts')).toBe(false);
    expect(isIgnored(patterns, 'server/src/a/b.test.ts')).toBe(true);
    expect(isIgnored(patterns, 'client/node_modules/x/index.js')).toBe(true);
  });
});

describe('the compose tag scan reads tags, not text that looks like one (#72)', () => {
  it('leaves a trailing comment that mentions a tag alone', () => {
    const text = 'services:\n  web:\n    image: x  # we do not use !reset here\n';
    expect(stripComposeOverride(text, 'compose.yaml')).toBe(text);
  });

  it('leaves a quoted scalar that contains a tag alone', () => {
    const text = 'services:\n  web:\n    command: "echo !reset"\n';
    expect(stripComposeOverride(text, 'compose.yaml')).toBe(text);
  });

  it('still strips Compose\'s own !override where a node starts', () => {
    const text = 'services:\n  web:\n    ports: !override\n      - "80:80"\n';
    expect(stripComposeOverride(text, 'compose.e2e.yaml')).toBe('services:\n  web:\n    ports:\n      - "80:80"\n');
  });

  it('still throws on a tag this guard does not model, and names it', () => {
    const text = 'services:\n  web:\n    image: !reset x\n';
    expect(() => stripComposeOverride(text, 'compose.yaml')).toThrow(/carries the YAML tag !reset/);
  });

  it('throws on a tag on a sequence item too', () => {
    const text = 'services:\n  web:\n    ports:\n      - !reset\n';
    expect(() => stripComposeOverride(text, 'compose.yaml')).toThrow(/carries the YAML tag !reset/);
  });

  it('throws on a tag in flow style', () => {
    const text = 'services:\n  web:\n    environment: [!reset, A=1]\n';
    expect(() => stripComposeOverride(text, 'compose.yaml')).toThrow(/carries the YAML tag !reset/);
  });
});

describe('deploy.sh keeps backups part of the release (043, audit BKP-01)', () => {
  const deploySh = fs
    .readFileSync(path.join(repoRoot, 'deploy/scripts/deploy.sh'), 'utf8')
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');
  const at = (text: string) => {
    const index = deploySh.indexOf(text);
    expect(index).toBeGreaterThan(-1);
    return index;
  };

  it('builds the backup image before the migration runs and aborts the release when the build fails', () => {
    expect(deploySh).toMatch(/compose build backup \|\| abort/);
    expect(at('compose build backup')).toBeLessThan(at('run --rm --no-deps migrate'));
  });

  it('starts the backup service before the new API and aborts when it is not running — never a warning', () => {
    // #208: the array is expanded with the `+` form, so an empty BUILD_FLAGS is nothing at all on bash 3.2 rather than an unbound variable.
    expect(deploySh).toMatch(/compose up -d \$\{BUILD_FLAGS\[@\]\+"\$\{BUILD_FLAGS\[@\]\}"\} backup \|\| abort/);
    expect(deploySh).toMatch(/backup_running \|\| abort/);
    // D1: the API is brought up with `--wait` (it must become healthy) and the backup runs first
    expect(at('compose up -d ${BUILD_FLAGS[@]+"${BUILD_FLAGS[@]}"} backup')).toBeLessThan(at('if ! compose up -d ${BUILD_FLAGS[@]+"${BUILD_FLAGS[@]}"} --wait'));
    expect(deploySh).not.toMatch(/warning: backup/);
  });

  // 2026-12-16: run 49847577180's e2e job stalled on `RUN npm ci` in the api image for 33 minutes with no output and was
  // killed by the job's budget. npm's default fetch retries wait far longer than a build should, so every `npm ci` in an
  // image says how long it is willing to wait; without this, a registry stall is silence rather than an error.
  //
  // The first version of this case was `it.each` over three named files, and the reviewer added a fourth Dockerfile with a
  // bare `RUN npm ci` and it stayed green - a guard that repeats the bug it was written to prevent, and worse than none
  // because it reads as coverage. It walks the repository now: no list to maintain, and an image added tomorrow is checked
  // the day it appears.
  it('every RUN npm ci in every Dockerfile carries explicit fetch retries and a timeout', () => {
    const skip = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', 'playwright-report', 'test-results']);
    const dockerfiles: string[] = [];
    const seen = new Set<string>();
    const walk = (directory: string) => {
      // `statSync` rather than the dirent: a checkout can reach its own directories through a symlink, and a walk that
      // silently skips those finds one Dockerfile out of four and passes.
      const real = fs.realpathSync(directory);
      if (seen.has(real)) return;
      seen.add(real);
      for (const entry of fs.readdirSync(directory)) {
        if (skip.has(entry)) continue;
        const full = path.join(directory, entry);
        // A dangling symlink is not a Dockerfile and must not fail this case; anything that can be stat'd is walked.
        const stat = fs.existsSync(full) ? fs.statSync(full) : null;
        if (stat?.isDirectory()) walk(full);
        else if (stat && !entry.includes('dockerignore') && (entry === 'Dockerfile' || entry.endsWith('.Dockerfile'))) {
          dockerfiles.push(full);
        }
      }
    };
    walk(repoRoot);
    // A walk that found nothing would pass silently, which is the failure mode this case exists for.
    expect(dockerfiles.length).toBeGreaterThanOrEqual(3);
    const offenders = dockerfiles.flatMap((file) =>
      fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => /^RUN npm ci\b/.test(line))
        .filter((line) => !line.includes('--fetch-retries=') || !line.includes('--fetch-timeout='))
        .map((line) => `${path.relative(repoRoot, file)}: ${line}`),
    );
    expect(offenders).toEqual([]);
  });
});
