import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THEME_STORAGE_KEY, applyThemeChoice, readStoredChoice, resolveTheme, startThemeSync } from '../src/theme';

/** A controllable `prefers-color-scheme: dark` query: `set(true)` fires a change like the device switching. */
const fakeMedia = (initial: boolean) => {
  let matches = initial;
  const listeners = new Set<(e: { matches: boolean }) => void>();
  const query = {
    get matches() {
      return matches;
    },
    media: '(prefers-color-scheme: dark)',
    addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: (e: { matches: boolean }) => void) => listeners.delete(fn),
  };
  window.matchMedia = vi.fn(() => query) as unknown as typeof window.matchMedia;
  return {
    set(next: boolean) {
      matches = next;
      listeners.forEach((fn) => fn({ matches: next }));
    },
    listenerCount: () => listeners.size,
  };
};

const html = () => document.documentElement;

describe('theme (030 R5)', () => {
  beforeEach(() => {
    localStorage.clear();
    html().removeAttribute('data-theme');
    html().style.colorScheme = '';
  });
  afterEach(() => {
    applyThemeChoice('light');
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('resolves System from the device and keeps explicit choices', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
  });

  it('reads the remembered choice, anything else as System', () => {
    expect(readStoredChoice()).toBe('system');
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    expect(readStoredChoice()).toBe('dark');
    localStorage.setItem(THEME_STORAGE_KEY, 'purple');
    expect(readStoredChoice()).toBe('system');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readStoredChoice()).toBe('system');
  });

  it('stores the word and sets the attribute and colour scheme', () => {
    fakeMedia(false);
    expect(applyThemeChoice('dark')).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(html().dataset.theme).toBe('dark');
    expect(html().style.colorScheme).toBe('dark');
  });

  it('follows the device while System and stops after an explicit choice', () => {
    const media = fakeMedia(false);
    applyThemeChoice('system');
    expect(html().dataset.theme).toBe('light');
    media.set(true);
    expect(html().dataset.theme).toBe('dark');
    applyThemeChoice('light');
    expect(media.listenerCount()).toBe(0);
    media.set(false);
    media.set(true);
    expect(html().dataset.theme).toBe('light');
  });

  it('still applies when storage is blocked', () => {
    fakeMedia(false);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(applyThemeChoice('dark')).toBe('dark');
    expect(html().dataset.theme).toBe('dark');
  });

  it('applies a choice made in another tab and stops on request', () => {
    fakeMedia(false);
    const stop = startThemeSync();
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'dark' }));
    expect(html().dataset.theme).toBe('dark');
    window.dispatchEvent(new StorageEvent('storage', { key: 'something.else', newValue: 'light' }));
    expect(html().dataset.theme).toBe('dark');
    stop();
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'light' }));
    expect(html().dataset.theme).toBe('dark');
  });

  it('notifies listeners of a change from another tab', () => {
    fakeMedia(false);
    const seen: string[] = [];
    const stop = startThemeSync((choice) => seen.push(choice));
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'system' }));
    stop();
    expect(seen).toEqual(['system']);
  });
});
