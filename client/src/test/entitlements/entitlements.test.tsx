import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route } from 'react-router-dom';
import { renderPage } from '../render';
import { adminUser } from '../mocks/api';
import { useEntitlements } from '../../hooks/useEntitlements';
import { usePermissions } from '../../hooks/usePermissions';
import { NotInPlanNotice } from '../../components/plan/NotInPlanNotice';
import RequirePermission from '../../components/RequirePermission';
import Sidebar from '../../layout/Sidebar';
import { sidebarTiers, viewerTier } from '../../layout/navigation';
import { PatientPerioSection } from '../../components/perio/PatientPerioSection';
import * as perioApi from '../../api/perio';
import { intakeApi } from '../../api/intake';
import { EncounterIntakeCard } from '../../components/intake/EncounterIntakeCard';

vi.mock('../../api/perio');
vi.mock('../../api/intake', async (orig) => ({ ...(await orig<typeof import('../../api/intake')>()), intakeApi: { getForEncounter: vi.fn() } }));

/** 028 (§25 P33): a plan that leaves a module out hides tools and locks the records of record modules. */
const withPlan = (patch: Partial<typeof adminUser> & { modules?: string[]; read_only_modules?: string[]; features?: string[] }, drop: string[] = []) => ({
  ...adminUser,
  ...patch,
  permissions: adminUser.permissions.filter((p) => !drop.includes(p)),
});

const Probe = () => {
  const e = useEntitlements();
  return (
    <ul>
      <li>segmentation:{String(e.hasModule('core.segmentation'))}</li>
      <li>perio-readonly:{String(e.isReadOnly('dental.perio'))}</li>
      <li>3d:{String(e.hasFeature('dental.perio.3d'))}</li>
    </ul>
  );
};

describe('useEntitlements', () => {
  it('reads everything as on for a session without the lists', () => {
    renderPage(<Probe />);
    expect(screen.getByText('segmentation:true')).toBeInTheDocument();
    expect(screen.getByText('perio-readonly:false')).toBeInTheDocument();
    expect(screen.getByText('3d:true')).toBeInTheDocument();
  });

  it('follows the session lists', () => {
    renderPage(<Probe />, { user: withPlan({ modules: ['core.patients'], read_only_modules: ['dental.perio'], features: ['core.patients'] }) });
    expect(screen.getByText('segmentation:false')).toBeInTheDocument();
    expect(screen.getByText('perio-readonly:true')).toBeInTheDocument();
    expect(screen.getByText('3d:false')).toBeInTheDocument();
  });
});

const WithheldProbe = () => {
  const { can, withheldByPlan } = usePermissions();
  return (
    <ul>
      <li>send:{String(can('invoices', 'send'))}</li>
      <li>withheld:{String(withheldByPlan('invoices', 'send'))}</li>
    </ul>
  );
};

/** #47: a grant the plan removed is named in the session, so the screen can disable the control and say why. */
describe('withheldByPlan', () => {
  it('separates a pair the plan removed from a pair the user never held', () => {
    const withheldUser = { ...adminUser, withheld_permissions: ['invoices:send'] } as typeof adminUser;
    const first = renderPage(<WithheldProbe />, { user: withheldUser });
    expect(screen.getByText('send:false')).toBeInTheDocument();
    expect(screen.getByText('withheld:true')).toBeInTheDocument();
    first.unmount();

    renderPage(<WithheldProbe />);
    expect(screen.getByText('withheld:false')).toBeInTheDocument();
  });
});

describe('NotInPlanNotice', () => {
  it('shows only for a read-only record module', () => {
    renderPage(<NotInPlanNotice module="dental.perio" />, { user: withPlan({ modules: [], read_only_modules: ['dental.perio'] }) });
    expect(screen.getByText(/Included in a higher plan/)).toBeInTheDocument();
    expect(screen.getByText(/Periodontal charting is not part of your clinic plan/)).toBeInTheDocument();
  });

  it('renders nothing when the module is in the plan', () => {
    renderPage(<NotInPlanNotice module="dental.perio" />);
    expect(screen.queryByText(/Included in a higher plan/)).not.toBeInTheDocument();
  });
});

describe('navigation and route guard for a tool module that is off', () => {
  const drop = ['segmentation:read', 'segmentation:write'];
  const sidebar = <Sidebar collapsed={false} wide drawerOpen={false} onDrawerClose={() => undefined} />;

  it('shows the Segments and Campaigns entries when the grant is held', () => {
    adminUser.permissions.push('segmentation:read');
    renderPage(sidebar, { user: adminUser });
    // #138: marketing is needed monthly, so it sits in the second tier - one click, not gone.
    fireEvent.click(screen.getByTestId('nav-more'));
    expect(screen.getByRole('link', { name: /Segments/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Campaigns/ })).toBeInTheDocument();
    adminUser.permissions.splice(adminUser.permissions.indexOf('segmentation:read'), 1);
  });

  it('hides them when the plan removed the grant', () => {
    renderPage(sidebar, { user: withPlan({ modules: ['core.patients'] }, drop) });
    expect(screen.queryByRole('link', { name: /Segments/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Campaigns/ })).not.toBeInTheDocument();
  });

  it('redirects a guarded route to the dashboard', async () => {
    renderPage(
      <RequirePermission permission="segmentation:read">
        <p>Segments page</p>
      </RequirePermission>,
      { route: '/marketing/segments', path: '/marketing/segments', user: withPlan({ modules: ['core.patients'] }, drop), extraRoutes: <Route path="/dashboard" element={<p>Dashboard page</p>} /> }
    );
    expect(await screen.findByText('Dashboard page')).toBeInTheDocument();
    expect(screen.queryByText('Segments page')).not.toBeInTheDocument();
  });
});

describe('the perio section of a clinic without the module', () => {
  beforeEach(() => {
    vi.mocked(perioApi.list).mockResolvedValue([]);
  });

  it('explains the plan and offers no New exam', async () => {
    renderPage(<PatientPerioSection patientId="p1" />, {
      user: withPlan({ modules: ['core.patients'], read_only_modules: ['dental.perio'] }, ['perio_chart:write', 'perio_chart:reopen']),
    });
    await waitFor(() => expect(perioApi.list).toHaveBeenCalled());
    expect(screen.getByText(/Included in a higher plan/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New exam/ })).not.toBeInTheDocument();
  });

  it('keeps New exam in a clinic that has the module', async () => {
    renderPage(<PatientPerioSection patientId="p1" />);
    await waitFor(() => expect(perioApi.list).toHaveBeenCalled());
    expect(screen.queryByText(/Included in a higher plan/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /New exam/ })).toBeInTheDocument();
  });
});

/**
 * 079 (WP-15 T098-03): a clinic that bought inventory or purchasing and not accounting. Two things have to hold - it reaches its own screen, and when
 * the capability is withheld its records stay readable while everything else is off, with the capability named rather than "a module".
 */
describe('a clinic with inventory and no accounting', () => {
  const stockOnly = () =>
    withPlan(
      { modules: ['core.patients', 'core.inventory', 'core.procurement'], read_only_modules: [] },
      adminUser.permissions.filter((p) => !p.startsWith('accounting:') && !p.startsWith('invoices:') && !p.startsWith('payments:'))
    );

  it('gets the inventory entry and is ranked with the money viewers', () => {
    const user = { ...stockOnly(), permissions: [...stockOnly().permissions, 'inventory:read', 'procurement:read'] };
    const canAny = (pairs: string[]) => pairs.some((p) => user.permissions.includes(p));
    // The entry is `occasional`: it sits below the sidebar's line until that control opens it, so what this proves is that the tiers carry it for this
    // session - not that it is painted on first render.
    const tiers = sidebarTiers(canAny);
    expect(tiers.occasional.map((item) => item.to)).toContain('/billing/accounting/inventory');
    expect(viewerTier(canAny)).toBe('money');
    void user;
  });

  it('reaches the screen through its own guard', async () => {
    const user = { ...stockOnly(), permissions: [...stockOnly().permissions, 'inventory:read'] };
    renderPage(
      <RequirePermission permission={['inventory:read', 'procurement:read']}>
        <p>Inventory page</p>
      </RequirePermission>,
      { route: '/billing/accounting/inventory', path: '/billing/accounting/inventory', user }
    );
    expect(await screen.findByText('Inventory page')).toBeInTheDocument();
  });

  it('names the capability when the plan withholds it, and says the records stay readable', () => {
    renderPage(<NotInPlanNotice module="core.inventory" />, { user: withPlan({ modules: ['core.patients'], read_only_modules: ['core.inventory'] }) });
    expect(screen.getByText(/Included in a higher plan/)).toBeInTheDocument();
    expect(screen.getByText(/Inventory is not part of your clinic plan/)).toBeInTheDocument();
  });

  it('says nothing when the clinic has the capability', () => {
    renderPage(<NotInPlanNotice module="core.inventory" />, { user: withPlan({ modules: ['core.patients', 'core.inventory'], read_only_modules: [] }) });
    expect(screen.queryByText(/Included in a higher plan/)).not.toBeInTheDocument();
  });
});

describe('the visit intake card of a clinic without the module', () => {
  const encounter = { id: 'e1', status: 'in_progress' as const, patient: { id: 'p1', first_name: 'A', last_name: 'B' } };

  it('explains the plan and offers no Record button', async () => {
    vi.mocked(intakeApi.getForEncounter).mockResolvedValue(null);
    renderPage(<EncounterIntakeCard encounter={encounter} intake={null} onChange={() => undefined} />, {
      user: withPlan({ modules: ['core.patients'], read_only_modules: ['core.intake'] }, ['encounters:record_intake']),
    });
    await waitFor(() => expect(intakeApi.getForEncounter).toHaveBeenCalled());
    expect(screen.getByText(/Included in a higher plan/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Record|Edit/ })).not.toBeInTheDocument();
  });
});
