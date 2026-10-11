import { describe, expect, it } from 'vitest';
import {
  collectInitialFiles,
  gzipSize,
  measureBundle,
} from '../../../scripts/check-bundle-size.mjs';

// A representative Vite manifest: an entry importing one static chunk + its CSS, plus a lazily-loaded
// (dynamic-only) route chunk that must NOT count toward the first download.
const FIXTURE_MANIFEST = {
  'src/main.tsx': {
    file: 'assets/main-abc123.js',
    src: 'src/main.tsx',
    isEntry: true,
    imports: ['_vendor-chunk.js'],
    dynamicImports: ['src/pages/PatientHub.tsx'],
    css: ['assets/main-xyz987.css'],
  },
  '_vendor-chunk.js': {
    file: 'assets/vendor-def456.js',
  },
  'src/pages/PatientHub.tsx': {
    file: 'assets/PatientHub-lazy999.js',
    isDynamicEntry: true,
  },
};

describe('check-bundle-size.mjs (US6/US7, R27, FR-040)', () => {
  it('collects the entry, its static imports and their css — never a dynamic-only chunk', () => {
    const files = collectInitialFiles(FIXTURE_MANIFEST);
    expect(files).toEqual(
      new Set(['assets/main-abc123.js', 'assets/main-xyz987.css', 'assets/vendor-def456.js']),
    );
    expect(files.has('assets/PatientHub-lazy999.js')).toBe(false);
  });

  it('gzips bytes, not raw size (compressible content shrinks)', () => {
    const repetitive = Buffer.from('a'.repeat(10_000), 'utf8');
    expect(gzipSize(repetitive)).toBeLessThan(repetitive.length);
  });

  it('sums the gzip size of every first-download file against a fixture content set', () => {
    const contents: Record<string, Buffer> = {
      'assets/main-abc123.js': Buffer.from('a'.repeat(200_000), 'utf8'), // ~200 bytes gzipped
      'assets/main-xyz987.css': Buffer.from('b'.repeat(2_000), 'utf8'),
      'assets/vendor-def456.js': Buffer.from('c'.repeat(300_000), 'utf8'),
    };
    const { files, totalBytes } = measureBundle({
      manifest: FIXTURE_MANIFEST,
      distRoot: '/fixture-dist',
      // The .mjs module's own (untyped) signature infers a stricter Buffer generic (NonSharedBuffer) than this
      // fixture needs — harmless outside this test, so it is cast at the boundary.
      readFile: ((file: string) => {
        const key = file.replace(/^[/\\]fixture-dist[/\\]/, '').replace(/\\/g, '/');
        const buf = contents[key];
        if (!buf) throw new Error(`no fixture content for ${file}`);
        return buf;
      }) as unknown as Parameters<typeof measureBundle>[0]['readFile'],
    });

    expect(files).toHaveLength(3);
    // Highly repetitive content gzips to a tiny fraction of its raw size.
    expect(totalBytes).toBeLessThan(2_000);
    expect(totalBytes).toBeGreaterThan(0);
  });

  it('never counts a dynamically-imported-only chunk even when it has its own css', () => {
    const manifest = {
      ...FIXTURE_MANIFEST,
      'src/pages/PatientHub.tsx': {
        file: 'assets/PatientHub-lazy999.js',
        isDynamicEntry: true,
        css: ['assets/PatientHub-lazy999.css'],
      },
    };
    const files = collectInitialFiles(manifest);
    expect(files.has('assets/PatientHub-lazy999.css')).toBe(false);
  });
});
