import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { LucideIcon } from 'lucide-react';
import { Card, buttonClassName } from '../ui';

export interface QuickLink {
  to: string;
  labelKey: string;
  icon: LucideIcon;
}

export interface QuickLinksProps {
  title: string;
  links: QuickLink[];
  /** Said instead of the links when there are none. */
  emptyText?: string;
}

/**
 * 025 contracts/ui.md (*FinanceDashboard*, *WelcomeDashboard*; rules §6a): the pages a user opens most, one click each
 * from the home page — real links styled as buttons.
 */
export function QuickLinks({ title, links, emptyText }: QuickLinksProps) {
  const { t } = useTranslation();
  if (links.length === 0 && !emptyText) return null;
  return (
    <Card title={title} aria-label={title}>
      {links.length === 0 ? (
        <p className="text-sm text-text-secondary">{emptyText}</p>
      ) : (
        <ul className="flex flex-wrap gap-ds-2">
          {links.map(({ to, labelKey, icon: Icon }) => (
            <li key={to}>
              <Link to={to} className={buttonClassName({ variant: 'secondary', size: 'sm' })}>
                <Icon className="h-4 w-4" aria-hidden="true" />
                {t(labelKey)}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default QuickLinks;
