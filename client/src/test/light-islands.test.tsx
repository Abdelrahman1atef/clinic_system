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
  'components/dental/ToothChart.tsx', // both chart styles, their legends, the tooth picker drawing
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

  it('the kit BarChart is an island in every state that draws bars', () => {
    expect(read(path.join(kitDir, 'BarChart.tsx')).match(/\{\.\.\.LIGHT_ISLAND\}/g)).toHaveLength(2);
  });

  it('the tooth chart renders inside a light island even on a dark page', () => {
    render(
      <div data-theme="dark">
        <ToothChart teeth={[toothFor(3), toothFor(14)]} selectedToothIds={[]} onSelect={() => {}} labelMode="universal" style="basic" />
      </div>
    );
    const island = screen.getByTestId('tooth-chart-island');
    expect(island).toHaveAttribute('data-theme', 'light');
    expect(island).toHaveClass('light-island');
  });

  it('a report bar chart renders inside a light island', () => {
    const { container } = render(
      <div data-theme="dark">
        <BarChart ariaLabel="Revenue" format={String} data={[{ key: 'jan', label: 'Jan', values: [10] }]} series={[{ name: 'Billed', token: 'chart-1' }]} />
      </div>
    );
    const figure = container.querySelector('figure');
    expect(figure).toHaveAttribute('data-theme', 'light');
  });

  it('never filters or inverts images, video or canvas (FR-020a)', () => {
    const offenders = [...walk(srcDir), ...walk(kitDir), ...walk(path.resolve(kitDir, '../styles'))].filter((file) =>
      /\binvert(-\d+)?\b|filter:\s*invert|mix-blend-mode:\s*difference/.test(read(file))
    );
    expect(offenders.map((file) => path.relative(srcDir, file))).toEqual([]);
  });
});
