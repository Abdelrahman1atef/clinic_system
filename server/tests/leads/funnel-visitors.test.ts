import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp } from '../setup/platform';
import * as siteEventService from '../../src/modules/site-event/site-event.service';

/** 031 (MVP v1.26 §26 G12, G20, G23; contracts/clinic-api.md *Platform funnel*): visitor steps and minutes to the first booking. */
const SESSIONS = ['1a2b3c4d-0000-4000-8000-000000000001', '1a2b3c4d-0000-4000-8000-000000000002', '1a2b3c4d-0000-4000-8000-000000000003'];
const event = (name: string, session: string, language = 'en') => ({ name, session_id: session, language, path: '/' });

describe('platform funnel — visitor steps', () => {
  let token: string;

  beforeAll(async () => {
    await resetDb();
    const session = await platformSignIn(app, await createAdmin({ role: 'platform_viewer' }));
    await stepUp(app, session);
    token = session.token;
    await siteEventService.record([
      event('landing_view', SESSIONS[0]),
      event('landing_view', SESSIONS[1]),
      event('landing_view', SESSIONS[2], 'ar'),
      event('journey_started', SESSIONS[0]),
      event('body_region_selected', SESSIONS[0]),
      event('specialty_selected', SESSIONS[0]),
      event('specialty_selected', SESSIONS[0]),
      event('demo_started', SESSIONS[2], 'ar'),
      event('signup_started', SESSIONS[0]),
    ]);
    const now = Date.now();
    const clinic = (name: string, minutes: number | null) =>
      prisma.organization.create({
        data: { currency: 'SAR', country: 'SA', name, signup_at: new Date(now - 60 * 60 * 1000), first_appointment_at: minutes === null ? null : new Date(now - 60 * 60 * 1000 + minutes * 60 * 1000) },
      });
    await clinic('Fast', 10);
    await clinic('Middle', 20);
    await clinic('Slow', 45);
    await clinic('Not yet', null);
  });
  afterAll(disconnectDb);

  const funnel = (query = '') => request(app).get(`${PLATFORM_API}/funnel${query}`).set(platformBearer(token));

  it('counts distinct sessions per visitor step and reports the median minutes to the first appointment', async () => {
    const res = await funnel();
    expect(res.status).toBe(200);
    const steps = Object.fromEntries(res.body.data.visitor_steps.map((s: { step: string; sessions: number }) => [s.step, s.sessions]));
    expect(res.body.data.visitor_steps.map((s: { step: string }) => s.step)).toEqual(['visit', 'engaged', 'explored', 'specialty_chosen', 'fit_shown', 'demand_captured', 'proof', 'proof_completed', 'intent']);
    expect(steps).toMatchObject({ visit: 3, engaged: 1, explored: 1, specialty_chosen: 1, fit_shown: 0, proof: 1, proof_completed: 0, intent: 1 });
    expect(res.body.data.minutes_to_first_appointment).toBe(20);
    expect(res.body.data.steps.length).toBeGreaterThan(0);
  });

  it('filters visitor steps by language', async () => {
    const res = await funnel('?language=ar');
    const steps = Object.fromEntries(res.body.data.visitor_steps.map((s: { step: string; sessions: number }) => [s.step, s.sessions]));
    expect(steps).toMatchObject({ visit: 1, proof: 1, specialty_chosen: 0 });
  });
});
