import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LayoutDashboard, UserPlus } from 'lucide-react';
import { usePermissions } from '../../hooks/usePermissions';
import { visibleSections } from '../../layout/navigation';
import { localToday } from '../../utils/date';
import { Button, PageHeader } from '../ui';
import { useDashboardHeading } from './dashboardHeading';
import { QuickLinks, type QuickLink } from './QuickLinks';

/**
 * 025 US6 (FR-005; MVP v1.20 §15 rule 2; research R11; contracts/ui.md *WelcomeDashboard*): the home page of a user who
 * reads neither appointments nor reports (a custom role) — a greeting and the pages their grants open, one click each
 * (the sidebar's items), with *New patient* for those who register patients (014 P1). No placeholder figures.
 */
export function WelcomeDashboard() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { can, canAny, canFullyAny } = usePermissions();
  const [date] = useState(localToday);
  const heading = useDashboardHeading(date);

  const links: QuickLink[] = visibleSections(canAny, canFullyAny)
    .flatMap((section) => section.items)
    .filter((item) => item.to !== '/dashboard')
    .map(({ to, labelKey, icon }) => ({ to, labelKey, icon }));

  return (
    <div data-testid="welcome-dashboard" className="space-y-ds-5">
      <PageHeader
        title={heading.title}
        subtitle={heading.subtitle}
        icon={<LayoutDashboard />}
        actions={
          can('patients', 'create') && (
            <Button onClick={() => navigate('/patients/new')}>
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              {t('dashboard.new_patient')}
            </Button>
          )
        }
      />
      <QuickLinks title={t('dashboard.welcome.quick_links')} links={links} emptyText={t('dashboard.welcome.nothing')} />
    </div>
  );
}

export default WelcomeDashboard;
