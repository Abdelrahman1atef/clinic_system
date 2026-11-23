import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ThemeToggle from '../src/islands/ThemeToggle';
import { ar } from '../src/i18n/ar';
import { en } from '../src/i18n/en';

/** 069: the public site's light / dark switch and its first-paint script. */
const runThemeScript = () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../public/site-theme.js'), 'utf8');
  new Function(source)();
};

describe('first-paint theme script', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.lang = 'ar';
    document.documentElement.dir = 'rtl';
  });

  it('paints the remembered choice and leaves language and direction alone', () => {
    localStorage.setItem('clinic-ui.theme', 'dark');
    runThemeScript();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('falls back to light without a choice or a dark device', () => {
    runThemeScript();
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});

describe('ThemeToggle', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.dataset.theme = 'light';
  });

  it('switches to dark, remembers it, and names the way back', async () => {
    render(<ThemeToggle toDark={en.nav.theme_to_dark} toLight={en.nav.theme_to_light} />);
    await userEvent.click(screen.getByRole('button', { name: en.nav.theme_to_dark }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem('clinic-ui.theme')).toBe('dark');
    expect(screen.getByRole('button', { name: en.nav.theme_to_light })).toBeInTheDocument();
  });

  it('starts from the theme already painted', () => {
    document.documentElement.dataset.theme = 'dark';
    render(<ThemeToggle toDark={ar.nav.theme_to_dark} toLight={ar.nav.theme_to_light} />);
    expect(screen.getByRole('button', { name: ar.nav.theme_to_light })).toBeInTheDocument();
  });
});
