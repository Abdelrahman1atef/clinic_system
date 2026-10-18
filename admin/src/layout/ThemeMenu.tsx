import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Monitor, Moon, Sun } from 'lucide-react';
import { Button, Popover, ThemeChoiceControl } from '@clinic/ui';
import { useAuth } from '../context/AuthContext';

const ICONS = { light: Sun, dark: Moon, system: Monitor } as const;

/** 030 (FR-010): the console header's theme button — open it, pick Light / Dark / System (two clicks). */
export default function ThemeMenu() {
  const { t } = useTranslation();
  const { admin, setTheme } = useAuth();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  if (!admin) return null;
  const theme = admin.theme ?? 'system';
  const Icon = ICONS[theme];
  return (
    <>
      <Button
        ref={anchor}
        variant="secondary"
        size="sm"
        iconOnly
        aria-label={t('theme.menu_button')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon className="h-4 w-4" aria-hidden="true" />
      </Button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} label={t('theme.label')} placement="bottom">
        <ThemeChoiceControl value={theme} onChange={setTheme} showLabel />
      </Popover>
    </>
  );
}
