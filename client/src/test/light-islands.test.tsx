import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { render, screen } from '@testing-library/react';
import { BarChart } from '../components/ui';
import ToothChart from '../components/dental/ToothChart';
import { toothFor } from './components/dental/fixtures';

/**
 * 030 (MVP v1.25 §3 T4–T5, FR-018–FR-020a; research R8): clinical drawings, report charts and QR codes are light
 * islands — they keep their light colours inside a dark page — and images are never filtered or inverted.
 */
const srcDir = path.resolve(__dirname, '..');
const kitDir = path.resolve(srcDir, '../../packages/ui/src');
const read = (file: string) => fs.readFileSync(file, 'utf8');

const ISLANDS = [
  'components/perio/PerioGraph.tsx', // exam, history and comparison graphs
  'components/perio/PerioHeatmap.tsx',
  'components/perio/Perio3DView.tsx',
  'components/perio/MicrobiologyCard.tsx', // the radar
  'pages/PerioResearch.tsx', // Bland-Altman plots
  'components/exchange/QrExportModal.tsx',
];

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' || entry.name === 'node_modules' ? [] : walk(full);
    return /\.(tsx?|css)$/.test(entry.name) ? [full] : [];
  });

describe('light islands (030)', () => {
  it.each(ISLANDS)('%s spreads LIGHT_ISLAND with the island class', (file) => {
    const source = read(path.join(srcDir, file));
    expect(source).toMatch(/\{\.\.\.LIGHT_ISLAND\}/);
    expect(source).toMatch(/lightIslandClassName/);
  });

  // Owner 2026-10-23: report charts follow the page's theme — no longer a light island.
  it('the kit BarChart is not an island', () => {
    expect(read(path.join(kitDir, 'BarChart.tsx'))).not.toMatch(/LIGHT_ISLAND|lightIslandClassName/);
  });

  // Owner 2026-10-31 (reverses 030 T4 for the tooth chart): the chart, its legend and the pickers follow the page's theme.
  it('the tooth chart is not an island: it follows a dark page', () => {
    expect(read(path.join(srcDir, 'components/dental/ToothChart.tsx'))).not.toMatch(/LIGHT_ISLAND|lightIslandClassName/);
    render(
      <div data-theme="dark">
        <ToothChart teeth={[toothFor(3), toothFor(14)]} selectedToothIds={[]} onSelect={() => {}} labelMode="universal" style="basic" />
      </div>
    );
    const wrapper = screen.getByTestId('tooth-chart');
    expect(wrapper).not.toHaveAttribute('data-theme');
    expect(wrapper).not.toHaveClass('light-island');
  });

  it('a report bar chart follows a dark page', () => {
    const { container } = render(
      <div data-theme="dark">
        <BarChart ariaLabel="Revenue" format={String} data={[{ key: 'jan', label: 'Jan', values: [10] }]} series={[{ name: 'Billed', token: 'chart-1' }]} />
      </div>
    );
    const figure = container.querySelector('figure');
    expect(figure).not.toHaveAttribute('data-theme');
    expect(figure).not.toHaveClass('light-island');
  });

  it('never filters or inverts images, video or canvas (FR-020a)', () => {
    const offenders = [...walk(srcDir), ...walk(kitDir), ...walk(path.resolve(kitDir, '../styles'))].filter((file) =>
      /\binvert(-\d+)?\b|filter:\s*invert|mix-blend-mode:\s*difference/.test(read(file))
    );
    expect(offenders.map((file) => path.relative(srcDir, file))).toEqual([]);
  });
});
