import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { runDemoClinic, OWNER_EMAIL } from '../../src/cli/demo-clinic';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit } from '../setup/audit';
import { provisionRoles, loginAs, bearer, setUpBilling, ADMIN_PASSWORD } from '../setup/auth';
import { registeredRoutes, type RegisteredRoute } from '../setup/routes';

/**
 * F1 (audit TEN-03, C1-05): the API-level cross-tenant tests were hand-picked. This sweep takes EVERY clinic route that has a path
 * parameter, calls it as the Owner of clinic B with the ids of clinic A's real rows (a complete demo clinic: patients, visits, plans,
 * perio, invoices, payments, messages, segments, campaigns ...), and requires:
 *   - no mutation answers success - a write by id on another clinic's row is refused, whatever it is;
 *   - a read that answers 2xx carries none of clinic A's ids or names;
 *   - nothing of clinic A changed afterwards (every table with `organization_id` and `updated_at`: same rows, same newest update).
 * A parameter the sweep cannot tie to a table gets a fresh random id (still refused). A new route is swept without anyone adding it here.
 */
const PASSWORD = 'Dem0-Clinic-Strong!';
const RANDOM_ID = '00000000-0000-4000-8000-0000000000bb';

/** The path segment before an `:id` -> the Prisma model whose ids it takes (only the ones that differ from a naive guess need care). */
const MODEL_OF_SEGMENT: Record<string, string> = {
  patients: 'patient', appointments: 'appointment', encounters: 'encounter', 'treatment-plans': 'treatmentPlan', documents: 'document',
  'derm-lesions': 'dermLesion', 'derm-biopsies': 'dermBiopsy', 'derm-photo-consents': 'dermPhotoConsent', 'perio-exams': 'perioExam',
  'microbiology-samples': 'microbiologySample', invoices: 'invoice', payments: 'payment', 'credit-notes': 'creditNote',
  'insurer-payments': 'insurerPayment', 'insurance-companies': 'insuranceCompany', messages: 'message', 'message-templates': 'messageTemplate',
  campaigns: 'campaign', segments: 'savedSegment', notifications: 'notification', 'data-requests': 'dataRequest', domains: 'tenantDomain',
  'tenant-exports': 'tenantExport', 'patient-imports': 'patientImport', 'text-suggestions': 'textSuggestion', waitlist: 'waitlistEntry',
  rooms: 'room', holidays: 'holiday', 'working-hours': 'workingHours', branches: 'branch', users: 'user', roles: 'role', services: 'service',
  'service-categories': 'serviceCategory', 'drug-catalog': 'drugCatalogItem', prescriptions: 'prescription', 'prescription-sets': 'prescriptionSet',
  'clinical-catalog': 'clinicalCatalogItem', 'additional-costs': 'additionalCost', procedures: 'procedure', 'dental-charts': 'dentalChart',
  'clinical-imports': 'clinicalImport', providers: 'user', displays: 'waitingDisplay', observations: 'dermObservation', photos: 'dermLesionPhoto',
  biopsies: 'dermBiopsy', teeth: 'toothRecord', findings: 'diagnosis', diagnoses: 'diagnosis', sets: 'prescriptionSet',
};

/** Routes the sweep leaves alone, each with the reason. */
const EXCLUDED_PREFIXES: [string, string][] = [
  ['/api/v1/platform', 'the operator realm has its own matrix (tests/platform)'],
  ['/api/public', 'public routes take no clinic token (tests/public, tests/signup)'],
  ['/api/v1/auth', 'sign-in, refresh, factor and hand-over routes take their own credentials (tests/auth, tests/mfa)'],
  ['/api/v1/webhooks', 'provider callbacks are signed, not signed in (tests/webhooks, tests/billing-webhook)'],
  ['/api/v1/dev', 'development-only routes, not mounted outside development'],
  ['/internal', 'the Caddy TLS question, answered with its own token'],
];

const isClinicParamRoute = (r: RegisteredRoute) => r.path.includes(':') && !EXCLUDED_PREFIXES.some(([prefix]) => r.path.startsWith(prefix));

describe('route sweep: clinic B\'s Owner with clinic A\'s ids (audit TEN-03)', () => {
  let tokenB: string;
  let tokenA: string;
  const histogram: Record<string, number> = {};
  const unauthorised: string[] = [];
  const answered: string[] = [];
  let aOrganizationId: string;
  const idsOf: Record<string, string[]> = {};
  const leakMarkers: string[] = [];
  let before: Record<string, string>;

  const delegate = (model: string): any => (prisma as any)[model];

  /** `table|count|newest update` for every table that has both `organization_id` and `updated_at`, for clinic A. */
  const snapshotOfA = async (): Promise<Record<string, string>> => {
    const tables = await prisma.$queryRawUnsafe<{ table_name: string }[]>(
      `SELECT c1.table_name FROM information_schema.columns c1 JOIN information_schema.columns c2 ON c1.table_name = c2.table_name AND c2.column_name = 'updated_at'
       WHERE c1.table_schema = 'public' AND c1.column_name = 'organization_id' ORDER BY c1.table_name`
    );
    const result: Record<string, string> = {};
    for (const { table_name } of tables) {
      const rows = await prisma.$queryRawUnsafe<{ c: number; m: Date | null }[]>(`SELECT count(*)::int AS c, max(updated_at) AS m FROM "${table_name}" WHERE organization_id = $1::uuid`, aOrganizationId);
      result[table_name] = `${rows[0].c}|${rows[0].m?.toISOString() ?? ''}`;
    }
    return result;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    const demo = await runDemoClinic({ size: 'small', password: PASSWORD });
    aOrganizationId = demo.organization_id;

    // Clinic B: an Owner of a clinic with one branch.
    const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Sweep B', email: 'owner-b@sweep.test', phone: '+966500000002', ...setUpBilling() } });
    const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main B', code: 'M-B', is_main: true } });
    const roles = await provisionRoles(organization.id);
    const ownerB = await prisma.user.create({
      data: {
        organization_id: organization.id, branch_id: branch.id, email: 'owner-b@sweep.test', password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: 'OwnerB', last_name: 'User', user_roles: { create: [{ role_id: roles.owner }] },
      },
    });
    tokenB = await loginAs(app, 'owner-b@sweep.test', ADMIN_PASSWORD);
    tokenA = await loginAs(app, OWNER_EMAIL, PASSWORD);

    const bOwn = new Set<string>([organization.id, branch.id, ownerB.id, ...Object.values(roles)]);
    // Clinic A's real ids, by model, and the names that must never show up in B's answers.
    for (const model of new Set(Object.values(MODEL_OF_SEGMENT))) {
      const d = delegate(model);
      if (!d?.findMany) continue;
      try {
        const rows = await d.findMany({ select: { id: true }, take: 400 });
        // keep only clinic A's (B has none of these yet apart from its own branch / role / user)
        idsOf[model] = rows.map((r: { id: string }) => r.id).filter((id: string) => !bOwn.has(id));
      } catch {
        // a model without an `id`, or one that cannot be listed this way: swept with a random id instead
      }
    }
    const names = await prisma.patient.findMany({ where: { organization_id: aOrganizationId }, select: { first_name: true, last_name: true }, take: 10 });
    leakMarkers.push('Demo Dental Clinic', ...names.flatMap((n) => [n.first_name, n.last_name]).filter((n) => n.length >= 4));
    before = await snapshotOfA();
  }, 180_000);
  afterAll(disconnectDb);

  const routes = registeredRoutes(app).filter(isClinicParamRoute);

  it('finds the routes it sweeps, and has clinic A\'s rows to point them at', () => {
    expect(routes.length).toBeGreaterThan(150);
    expect(idsOf.patient?.length).toBeGreaterThan(5);
    expect(idsOf.invoice?.length).toBeGreaterThan(0);
    expect(Object.keys(before).length).toBeGreaterThan(30);
  });

  /** The path with each `:param` replaced by an id of the model the segment before it names (the first of A's rows; the next one for a second param). */
  const concretePath = (route: RegisteredRoute) => {
    const parts = route.path.split('/');
    const used: Record<string, number> = {};
    return parts
      .map((part, i) => {
        if (!part.startsWith(':')) return part;
        const model = MODEL_OF_SEGMENT[parts[i - 1] ?? ''];
        const list = model ? idsOf[model] : undefined;
        if (!list || list.length === 0) return RANDOM_ID;
        const n = (used[model] = (used[model] ?? -1) + 1);
        return list[n % list.length];
      })
      .join('/');
  };

  const methods = ['get', 'post', 'put', 'patch', 'delete'] as const;
  // Writes first, each answered by the sweep itself: collect, then assert once so one run lists every offender.
  it('refuses every write by id, and answers no read with clinic A\'s data', async () => {
    const mutated: string[] = [];
    const leaked: string[] = [];
    for (const route of routes) {
      const method = route.method as (typeof methods)[number];
      if (!methods.includes(method)) continue;
      const url = concretePath(route);
      const call = (request(app) as any)[method](url).set(bearer(tokenB));
      const res = method === 'get' || method === 'delete' ? await call : await call.send({});
      const text = JSON.stringify(res.body ?? {});
      const label = `${method.toUpperCase()} ${route.path} -> ${res.status}`;
      histogram[res.status] = (histogram[res.status] ?? 0) + 1;
      if (res.status === 401) unauthorised.push(label);
      if (res.status >= 200 && res.status < 300) answered.push(label);
      if (res.status >= 200 && res.status < 300 && method !== 'get') mutated.push(label);
      if (res.status >= 200 && res.status < 300) {
        const marker = leakMarkers.find((m) => text.includes(m));
        const idHit = Object.values(idsOf).flat().find((id) => text.includes(id));
        if (marker || idHit) leaked.push(`${label} (${marker ?? idHit})`);
      } else if (leakMarkers.some((m) => text.includes(m))) {
        leaked.push(`${label} (a name in the error)`);
      }
    }
    expect({ mutated, leaked }).toEqual({ mutated: [], leaked: [] });
  }, 600_000);

  // The sweep must not pass because everything is refused for some other reason (a bad token, a module off): B is signed in, most answers are
  // "not found", and clinic A's own Owner reaches the very same ids.
  it("is not vacuous: B is signed in, the answers are mostly 404, and A's own Owner reads the same rows", async () => {
    expect(unauthorised.slice(0, 5)).toEqual([]);
    expect(histogram['404']).toBeGreaterThan(routes.length / 3);
    const own = await request(app).get(`/api/v1/patients/${idsOf.patient[0]}`).set(bearer(tokenA));
    expect(own.status).toBe(200);
    const foreign = await request(app).get(`/api/v1/patients/${idsOf.patient[0]}`).set(bearer(tokenB));
    expect(foreign.status).toBe(404);
    const ownInvoice = await request(app).get(`/api/v1/invoices/${idsOf.invoice[0]}`).set(bearer(tokenA));
    expect(ownInvoice.status).toBe(200);
    // eslint-disable-next-line no-console
    console.log('route sweep statuses', JSON.stringify(histogram), 'routes', routes.length, 'answered', JSON.stringify(answered));
  });

  it('left clinic A exactly as it was', async () => {
    expect(await snapshotOfA()).toEqual(before);
  });
});
