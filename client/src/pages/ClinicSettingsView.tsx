import { useTranslation } from 'react-i18next';
import { Settings } from 'lucide-react';
import { PageHeader } from '../components/ui';
import { ClinicSettings } from '../components/dashboard/ClinicDashboard';

export default function ClinicSettingsView() {
  const { t } = useTranslation();
  return (
    <div className="space-y-ds-4">
      <PageHeader title={t('dashboard.clinic_settings')} icon={<Settings />} />
      <ClinicSettings />
    </div>
  );
}
