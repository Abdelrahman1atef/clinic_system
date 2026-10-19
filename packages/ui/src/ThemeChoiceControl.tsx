import { useTranslation } from 'react-i18next';
import { Monitor, Moon, Sun } from 'lucide-react';
import { SegmentedControl } from './SegmentedControl';
import { THEME_CHOICES, type ThemeChoice } from './theme';

export interface ThemeChoiceControlProps {
  value: ThemeChoice;
  onChange: (choice: ThemeChoice) => void;
  size?: 'sm' | 'md';
  /** Show the visible *Theme* label above the options (the group is always named). */
  showLabel?: boolean;
  className?: string;
}

const ICONS = { light: Sun, dark: Moon, system: Monitor } as const;

/** 030 (FR-010): the one Light / Dark / System switch, used by the clinic user menu and the console header. */
export function ThemeChoiceControl({ value, onChange, size = 'sm', showLabel = false, className }: ThemeChoiceControlProps) {
  const { t } = useTranslation();
  const options = THEME_CHOICES.map((choice) => {
    const Icon = ICONS[choice];
    return { value: choice, label: t(`theme.${choice}`), icon: <Icon className="h-4 w-4" aria-hidden="true" /> };
  });
  return (
    <SegmentedControl<ThemeChoice>
      name="theme-choice"
      options={options}
      value={value}
      onChange={(choice) => choice && onChange(choice)}
      size={size}
      label={showLabel ? t('theme.label') : undefined}
      aria-label={t('theme.label')}
      className={className}
    />
  );
}
