import { describe, it, expect, beforeEach } from 'vitest';
import { act, screen } from '@testing-library/react';
import EntitlementRefusal from '../../layout/EntitlementRefusal';
import { ENTITLEMENT_REFUSED_EVENT, PLAN_LIMIT_REACHED_EVENT } from '../../api/client';
import { adminUser } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

const LIMIT = { limit: 'users', allowed: 5, used: 5, message: 'Your plan allows 5 for active users and you have 5.', upgrade_hint: { phone: '+966500000000', whatsapp: null, email: 'support@platform.test' } };
const fire = (name: string, detail: Record<string, unknown>) => act(() => void window.dispatchEvent(new CustomEvent(name, { detail })));

/**
 * 028 T053 (§25 P36): a creating call refused because a plan limit is reached toasts "allows N, you have N" and who to ask —
 * the Owner gets the support contacts, everyone else is told to ask the clinic Owner; background saves stay quiet.
 */
describe('<EntitlementRefusal>', () => {
  beforeEach(() => switchLanguage('en'));

  it('tells the Owner the limit, the figures and the support contacts', async () => {
    renderPage(<EntitlementRefusal />, { user: { ...adminUser, roles: ['owner'] } });
    fire(PLAN_LIMIT_REACHED_EVENT, LIMIT);
    expect(await screen.findByText('Your plan allows 5 for active users and you have 5. To change your plan, contact support: +966500000000 · support@platform.test.')).toBeInTheDocument();
  });

  it('tells everyone else to ask the clinic Owner', async () => {
    renderPage(<EntitlementRefusal />, { user: { ...adminUser, roles: ['receptionist'] } });
    fire(PLAN_LIMIT_REACHED_EVENT, LIMIT);
    expect(await screen.findByText('Your plan allows 5 for active users and you have 5. Ask your clinic Owner to change the plan.')).toBeInTheDocument();
  });

  it('writes stored bytes in megabytes', async () => {
    renderPage(<EntitlementRefusal />, { user: { ...adminUser, roles: ['receptionist'] } });
    fire(PLAN_LIMIT_REACHED_EVENT, { ...LIMIT, limit: 'storage_bytes', allowed: 10 * 1024 * 1024, used: 10 * 1024 * 1024 });
    expect(await screen.findByText(/allows 10 MB for stored files and images and you have 10 MB/)).toBeInTheDocument();
  });

  it('falls back to the server message when the details are incomplete, and stays quiet for background saves', async () => {
    renderPage(<EntitlementRefusal />, { user: { ...adminUser, roles: ['owner'] } });
    fire(PLAN_LIMIT_REACHED_EVENT, { message: 'Plan limit reached', background: true });
    expect(screen.queryByText('Plan limit reached')).not.toBeInTheDocument();
    fire(PLAN_LIMIT_REACHED_EVENT, { message: 'Plan limit reached' });
    expect(await screen.findByText('Plan limit reached')).toBeInTheDocument();
  });

  it('still shows the not-in-your-plan toast for an entitlement refusal', async () => {
    renderPage(<EntitlementRefusal />);
    fire(ENTITLEMENT_REFUSED_EVENT, { message: 'This feature is not included in your clinic plan' });
    expect(await screen.findByText('This feature is not included in your clinic plan')).toBeInTheDocument();
  });
});
