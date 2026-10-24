import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { SearchX } from 'lucide-react';
import { EmptyState } from '../components/ui';

/**
 * Final walk 2026-10-23: an address the app does not know (an old bookmark, a typo) used to render nothing at all —
 * no menu, no message. It now says so inside the app shell and offers the dashboard.
 */
export default function NotFound() {
  const { t } = useTranslation();
  return (
    <EmptyState
      icon={<SearchX />}
      title={t('not_found.title')}
      description={t('not_found.body')}
      action={
        <Link to="/dashboard" className="text-md font-semibold text-primary hover:underline">
          {t('not_found.home')}
        </Link>
      }
    />
  );
}
