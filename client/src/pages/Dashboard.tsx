import { usePermissions } from '../hooks/usePermissions';
import { ClinicDashboard } from '../components/dashboard/ClinicDashboard';
import { PlaceholderDashboard } from '../components/dashboard/PlaceholderDashboard';

/** 021 research R37: `/dashboard` stays everyone's home; what it shows depends on appointments:read. */
export default function Dashboard() {
  const { can } = usePermissions();
  return can('appointments', 'read') ? <ClinicDashboard /> : <PlaceholderDashboard />;
}
