import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * 079 (WP-03 T128): the packages the clinic app's bundle contains, recorded so the notices file can name them.
 *
 * The app has no `node_modules` in the installation: its dependencies are compiled into `dist/assets`, so a notices file built from the payload's
 * `server\node_modules` alone would leave out every package the browser actually runs. The bundle is the only place that list exists, and the
 * bundler is the only thing that knows it, so this reads the modules the build put in its chunks and writes their owning packages to
 * `dist/licenses/bundle-packages.json`. `scripts/third-party-notices.mjs` reads that file, resolves each package in the tree that built the bundle,
 * and quotes its licence text after checking the installed version is the version the bundle recorded.
 *
 * It is not taken from `package.json` or the lockfile: neither knows what the bundler kept, and a dependency that is installed but never imported
 * would be a notice for code that does not ship. A build that finds no modules, or no third-party package among them, fails here rather than writing
 * an empty list - an empty list would make the notices file silently short of the browser's dependencies.
 */
function bundlePackagesPlugin(): Plugin {
  const manifestOf = (dir: string): Record<string, unknown> | null => {
    try {
      return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Record<string, unknown>
    } catch {
      return null
    }
  }
  /**
   * A module id as a filesystem path. Rolldown hands these over in whatever form it resolved them: absolute on one platform, `file://` or
   * root-relative on another, and always with a query on the ones it versioned. The walk below only works on a real absolute path, so this
   * makes one - and it is the reason the third-party test below does not split on `sep`, which is `\\` on Windows and would never match a
   * module id that arrived with forward slashes.
   */
  const clientRoot = dirname(fileURLToPath(import.meta.url))
  // The repository root, so the recorded directory travels as a relative path: an absolute one would carry the build machine's layout into a file
  // that ships, and would be wrong on the machine that reads it. `client/` is a workspace of the root package, so the root is its parent.
  const repoRoot = resolve(clientRoot, '..')
  const recordedDir = (dir: string): string => {
    const path = relative(repoRoot, dir).split(/[\\/]/).join('/')
    return path === '' || path.startsWith('..') ? dir : path
  }
  const pathOf = (id: string): string => {
    let path = id.split('?')[0]
    if (path.startsWith('file://')) {
      path = decodeURIComponent(path.slice('file://'.length))
      if (/^\/[A-Za-z]:[\\/]/.test(path)) path = path.slice(1)
    }
    return isAbsolute(path) ? path : resolve(clientRoot, path)
  }
  /** The package a module belongs to: the nearest `package.json` above it. */
  const packageOf = (id: string): { dir: string; manifest: Record<string, unknown> } | null => {
    let dir = dirname(pathOf(id))
    for (;;) {
      if (existsSync(join(dir, 'package.json'))) {
        const manifest = manifestOf(dir)
        if (manifest) return { dir, manifest }
      }
      const parent = dirname(dir)
      if (parent === dir) return null
      dir = parent
    }
  }
  return {
    name: 'clinic:bundle-packages',
    apply: 'build',
    generateBundle(_outputOptions, bundle) {
      const ids = new Set<string>()
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') continue
        for (const id of Object.keys(item.modules ?? {})) ids.add(id)
      }
      if (ids.size === 0) {
        this.error('the bundle has no modules, so the packages it contains cannot be recorded - the notices file would be short of them')
      }
      const packages = new Map<string, { name: string; version: string; dir: string }>()
      const firstParty = new Set<string>()
      for (const id of ids) {
        if (!id || id.startsWith('\0') || id.startsWith('virtual:')) continue
        const owner = packageOf(id)
        if (!owner) continue
        const name = typeof owner.manifest.name === 'string' ? owner.manifest.name : ''
        if (!name) continue
        if (!owner.dir.split(/[\\/]/).includes('node_modules')) {
          firstParty.add(name)
          continue
        }
        // The directory is recorded, not just the name: two copies of one package at different versions can be in the tree at once (a nested
        // 0.0.8 under a dependent, a 1.5.1 at the top), and a notices file that resolved the name would quote the wrong copy's licence text. The
        // generator quotes from this directory, and searches only when it is absent - and says so when it had to.
        packages.set(name, {
          name,
          version: typeof owner.manifest.version === 'string' ? owner.manifest.version : '',
          dir: recordedDir(owner.dir),
        })
      }
      if (packages.size === 0) {
        this.error(
          'no third-party package was found among the bundle\'s modules: the app imports its dependencies, so an empty list means this plugin ' +
            'could not read them and the notices file would be short of every package the browser runs. The first module ids the bundle reported ' +
            `were ${[...ids].slice(0, 5).map((id) => JSON.stringify(id)).join(', ')}`,
        )
      }
      this.emitFile({
        type: 'asset',
        fileName: 'licenses/bundle-packages.json',
        source: `${JSON.stringify(
          {
            builtFrom: 'client',
            packages: [...packages.values()].sort((a, b) => a.name.localeCompare(b.name)),
            firstParty: [...firstParty].sort(),
          },
          null,
          2,
        )}\n`,
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    tailwindcss(),
    react(),
    bundlePackagesPlugin()
  ],
  build: {
    // 026 (R21): the modulePreload polyfill is an inline <script> in index.html — Caddy's CSP for the app has no
    // 'unsafe-inline' for scripts (contracts/endpoints.md), so it would be blocked anyway; the pilot's one target
    // (evergreen Chromium/WebKit) supports <link rel="modulepreload"> natively.
    modulePreload: { polyfill: false },
    // 026 (US6, R27, T062): scripts/check-bundle-size.mjs reads this to total the first download's gzip size.
    manifest: true,
    // 062 (bundle size): everything the entry imports statically is one chunk. Left to its own heuristic the bundler split that same set into 70 small files whenever the lazy graph
    // changed (the first download grew by 12 KB of gzip overhead without a line of new code); one `initial` group keeps it at three files whatever the lazy chunks do. Lazy routes stay lazy.
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'initial', tags: ['$initial'] }] } } },
  },
  // 027: the shared kit is TypeScript source in a workspace package — let Vite transform it, never pre-bundle it.
  optimizeDeps: { exclude: ['@clinic/ui'] },
  server: {
    // 026 (R1): same-origin in development so the `clinic_rt` cookie is sent — a cross-origin dev server would
    // need SameSite=None, widening exposure for no benefit (D1: one address in production too).
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        // C2-09: the API compares a clinic address's Origin with the Host it was addressed to, so the proxy keeps the browser's own Host
        // (slug.localhost:5173); rewriting it to localhost:5000 made refresh, logout and switch fail on a clinic address in development.
        changeOrigin: false,
      },
    },
  },
})
