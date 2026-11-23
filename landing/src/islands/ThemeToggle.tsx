import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { Button } from '@clinic/ui';
import { applyThemeChoice, startThemeSync, type ResolvedTheme } from '@clinic/ui/theme';

interface ThemeToggleProps {
  /** Names of the action (what a press does), per language — passed by the page, not read from a dictionary. */
  toDark: string;
  toLight: string;
}

const current = (): ResolvedTheme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

/**
 * Light / dark switch of the public site. `site-theme.js` has already painted the remembered or device theme before
 * the first frame; a press stores an explicit choice (same key as the apps), other tabs follow through `startThemeSync`.
 * The icon follows `<html data-theme>` in CSS (`.theme-toggle` in site.css), so it is right before this island loads.
 */
export default function ThemeToggle({ toDark, toLight }: ThemeToggleProps) {
  const [theme, setTheme] = useState<ResolvedTheme>('light');

  useEffect(() => {
    setTheme(current());
    const stop = startThemeSync(() => setTheme(current()));
    const observer = new MutationObserver(() => setTheme(current()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      stop();
      observer.disconnect();
    };
  }, []);

  const toggle = () => setTheme(applyThemeChoice(theme === 'dark' ? 'light' : 'dark'));

  return (
    <Button variant="ghost" size="sm" iconOnly aria-label={theme === 'dark' ? toLight : toDark} className="theme-toggle" onClick={toggle}>
      <Moon className="theme-toggle-moon h-4 w-4" aria-hidden="true" />
      <Sun className="theme-toggle-sun h-4 w-4" aria-hidden="true" />
    </Button>
  );
}
