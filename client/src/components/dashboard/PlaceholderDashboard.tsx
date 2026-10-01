import { CalendarDays, ClipboardCheck, UserPlus, Wallet } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { Button, PageHeader, StatCard, StatsGrid } from '../ui';

/** The dashboard as it was before 021: a greeting and four placeholder figures (real ones arrive with reporting). */
export const PlaceholderDashboard = () => {
  const { user } = useAuth();
  const { t } = useTranslation();
  const { can } = usePermissions();
  const navigate = useNavigate();
  const placeholder = t('dashboard.placeholder_hint');

  return (
    <div>
      <PageHeader
        title={`${t('dashboard.welcome')}, ${user?.first_name ?? ''} ${user?.last_name ?? ''}`.trim()}
        actions={
          // 014 P1 (S002-3): register a walk-in straight from the dashboard.
          can('patients', 'create') && (
            <Button onClick={() => navigate('/patients/new')}>
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              {t('dashboard.new_patient')}
            </Button>
          )
        }
      />
      <StatsGrid>
        <StatCard label={t('dashboard.today_appointments')} value={0} icon={<CalendarDays />} iconVariant="primary" hint={placeholder} />
        <StatCard label={t('dashboard.new_patients')} value={0} icon={<UserPlus />} iconVariant="green" hint={placeholder} />
        <StatCard label={t('dashboard.checked_in')} value={0} icon={<ClipboardCheck />} iconVariant="amber" hint={placeholder} />
        <StatCard label={t('dashboard.today_revenue')} value={0} icon={<Wallet />} iconVariant="blue" hint={placeholder} />
      </StatsGrid>
    </div>
  );
};
