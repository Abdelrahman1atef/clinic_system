import { usePermissions } from '../hooks/usePermissions';
import { ClinicDashboard } from '../components/dashboard/ClinicDashboard';
import { FinanceDashboard } from '../components/dashboard/FinanceDashboard';
import { WelcomeDashboard } from '../components/dashboard/WelcomeDashboard';
import { TransferOffersInbox } from '../components/care-episodes/TransferOffersInbox';
import { OverviewFigures } from '../components/reports/OverviewFigures';

/**
 * 021 research R37 / 025 research R11 (MVP v1.20 §15 rule 2, D5): `/dashboard` stays everyone's home; what it shows
 * depends on the grants — the clinic dashboard for appointment readers (with *Today at a glance* for Reports Read
 * holders), the finance dashboard for Reports Read holders who do not read appointments (the accountant), and a greeting
 * with quick links for everyone else. No placeholder figures.
 */
export default function Dashboard() {
  const { can } = usePermissions();
  const content = can('appointments', 'read') ? <ClinicDashboard /> : can('reports', 'read') ? <FinanceDashboard /> : <WelcomeDashboard />;
  return <>
    <div className="flex justify-end"><TransferOffersInbox /></div>
    {content}
    {/* 079 WP-13 T081-01/T081-02: one answer composed of the reports, and each figure's depth behind it. */}
    {can('reports', 'read') && <OverviewFigures />}
  </>;
}
