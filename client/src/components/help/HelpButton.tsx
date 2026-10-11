import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CircleHelp } from 'lucide-react';
import { buttonClassName } from '../ui';

/**
 * 026 (R29, D19, FR-054): reachable in one click from every signed-in screen — `TopHeader` mounts it before the
 * user menu. Carries the current screen (`?from=<pathname>`) so `Help.tsx` opens with that screen's topic first
 * (FR-054: "reachable in two" for that specific topic).
 */
export default function HelpButton() {
  const { t } = useTranslation();
  const location = useLocation();

  return (
    <Link
      to={`/help?from=${encodeURIComponent(location.pathname)}`}
      className={buttonClassName({ variant: 'ghost', size: 'sm', iconOnly: true })}
      aria-label={t('help.open')}
    >
      <CircleHelp className="h-5 w-5" aria-hidden="true" />
    </Link>
  );
}
