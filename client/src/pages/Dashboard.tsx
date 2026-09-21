import { CalendarDays, ClipboardCheck, UserPlus, Wallet } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { PageHeader, StatCard, StatsGrid } from '../components/ui';

export default function Dashboard() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const placeholder = t('dashboard.placeholder_hint');

  return (
    <div>
      <PageHeader title={`${t('dashboard.welcome')}, ${user?.first_name ?? ''} ${user?.last_name ?? ''}`.trim()} />
      <StatsGrid>
        <StatCard label={t('dashboard.today_appointments')} value={0} icon={<CalendarDays />} iconVariant="primary" hint={placeholder} />
        <StatCard label={t('dashboard.new_patients')} value={0} icon={<UserPlus />} iconVariant="green" hint={placeholder} />
        <StatCard label={t('dashboard.checked_in')} value={0} icon={<ClipboardCheck />} iconVariant="amber" hint={placeholder} />
        <StatCard label={t('dashboard.today_revenue')} value={0} icon={<Wallet />} iconVariant="blue" hint={placeholder} />
      </StatsGrid>
    </div>
  );
}
