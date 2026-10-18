import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Gallery, { COMPONENTS } from '../pages/dev/Gallery';
import { ToastProvider } from '../components/ui/Toast';
import { renderPage } from './render';
import { switchLanguage } from './setup';

const uiDir = path.resolve(__dirname, '../components/ui');
const gallerySource = fs.readFileSync(path.resolve(__dirname, '../pages/dev/Gallery.tsx'), 'utf8');

/** Every exported component/hook in components/ui/*.tsx (helpers in .ts files are excluded). */
const exportedComponents = fs
  .readdirSync(uiDir)
  .filter((f) => f.endsWith('.tsx'))
  .flatMap((f) => [...fs.readFileSync(path.join(uiDir, f), 'utf8').matchAll(/export (?:const|function) ([A-Z]\w+|use[A-Z]\w+)\b/g)].map((m) => m[1]))
  // Components are PascalCase (or use* hooks); SCREAMING_CASE exports are constants, not components.
  .filter((name) => /^[A-Z][a-z]|^use[A-Z]/.test(name));

describe('component gallery coverage (FR-011, SC-002)', () => {
  it('imports and lists every kit component', () => {
    const missingFromList = exportedComponents.filter((c) => !(COMPONENTS as readonly string[]).includes(c));
    const missingFromImport = exportedComponents.filter((c) => !new RegExp(`\\b${c}\\b`).test(gallerySource));
    expect({ missingFromList, missingFromImport }).toEqual({ missingFromList: [], missingFromImport: [] });
  });

  it.each(['en', 'ar'] as const)('renders a section per component in %s without console errors', async (lng) => {
    await switchLanguage(lng);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderPage(
      <ToastProvider>
        <Gallery />
      </ToastProvider>,
      { route: '/dev/gallery', path: '/dev/gallery' }
    );
    const sectionNames = COMPONENTS.filter((c) => !['TableHead', 'TableBody', 'TableRow', 'TableHeaderCell', 'TableCell', 'AvatarCell', 'TableActions', 'TableEmpty', 'TableCard', 'FilterBarItem', 'TimelineItem', 'DetailRow', 'StatsGrid', 'ToastProvider', 'useToast', 'TabPanel'].includes(c));
    for (const name of sectionNames) {
      expect(screen.getByRole('heading', { level: 2, name })).toBeInTheDocument();
    }
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('030: shows the primitives in a Light and a Dark column and previews the whole gallery in either theme', async () => {
    await switchLanguage('en');
    const user = userEvent.setup();
    renderPage(
      <ToastProvider>
        <Gallery />
      </ToastProvider>,
      { route: '/dev/gallery', path: '/dev/gallery' }
    );
    expect(screen.getByTestId('gallery-theme-light')).toHaveAttribute('data-theme', 'light');
    expect(screen.getByTestId('gallery-theme-dark')).toHaveAttribute('data-theme', 'dark');
    expect(within(screen.getByTestId('gallery-theme-dark')).getByRole('button', { name: 'primary' })).toBeInTheDocument();
    expect(screen.getByTestId('gallery-preview')).toHaveAttribute('data-theme', 'light');
    await user.click(within(screen.getByRole('radiogroup', { name: 'preview' })).getByRole('radio', { name: 'Dark theme' }));
    expect(screen.getByTestId('gallery-preview')).toHaveAttribute('data-theme', 'dark');
  });
});
