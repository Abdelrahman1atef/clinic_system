import { describe, expect, it } from 'vitest';
import { FORBIDDEN, findForbidden } from '../../../scripts/check-initial-contents.mjs';

// 062: the first download (the entry and what it imports statically) must not carry the PDF engine, the report builders, three.js or the Excel writer.
const MANIFEST = {
  'src/main.tsx': { file: 'assets/main-1.js', isEntry: true, imports: ['_vendor.js'], dynamicImports: ['src/reports/InvoiceReport.tsx'] },
  '_vendor.js': { file: 'assets/vendor-2.js' },
  'src/reports/InvoiceReport.tsx': { file: 'assets/InvoiceReport-3.js', isDynamicEntry: true },
};

const read = (files: Record<string, string>) => (file: string) => files[file.replace(/\\/g, '/').split('/').slice(-2).join('/')] ?? '';

describe('check-initial-contents.mjs (062: the initial group stays free of the lazy libraries)', () => {
  it('passes when the first download holds none of the markers, whatever a lazy chunk holds', () => {
    const files = { 'assets/main-1.js': 'console.log("app")', 'assets/vendor-2.js': 'react', 'assets/InvoiceReport-3.js': 'glyphForCodePoint Font family not registered reports.invoice.title' };
    expect(findForbidden({ manifest: MANIFEST, distRoot: 'dist', readFile: read(files) })).toEqual([]);
  });

  it('names the file and the library when a static import pulls one into the first download', () => {
    const files = { 'assets/main-1.js': 'x', 'assets/vendor-2.js': 'a glyphForCodePoint b WebGLRenderer c reports.footer.page_of d xl/worksheets/sheet1.xml' };
    const found = findForbidden({ manifest: MANIFEST, distRoot: 'dist', readFile: read(files) });
    expect(found.map((f) => f.name)).toEqual([
      'the PDF font engine (fontkit)',
      'the report builders (page footer)',
      'three.js',
      'the Excel writer (write-excel-file)',
    ]);
    expect(new Set(found.map((f) => f.file))).toEqual(new Set(['assets/vendor-2.js']));
  });

  it('lists the five things the planner named', () => {
    const names = FORBIDDEN.map((f) => f.name).join(' | ');
    for (const word of ['fontkit', 'react-pdf', 'report builders', 'three.js', 'Excel writer']) expect(names).toContain(word);
  });
});
