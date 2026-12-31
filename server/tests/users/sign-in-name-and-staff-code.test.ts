import request from 'supertest';
import app from '../../src/app';
import * as auditRepository from '../../src/modules/audit/audit.repository';
import * as userService from '../../src/modules/user/user.service';
import * as identityService from '../../src/modules/identity/identity.service';
import { createClinic } from '../setup/identity';
import { runAsOrganization } from '../../src/shared/request-context';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import bcrypt from 'bcryptjs';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext, ADMIN_EMAIL, ADMIN_PASSWORD } from '../setup/auth';

/**
 * 064 (owner 2026-12-30, Telegram 310508076): the sign-in name replaces the e-mail as the identifier, the e-mail becomes
 * optional, and a member carries a staff code per branch — one code in each branch, shown in the audit trail beside the
 * operation, and deliberately not the institution's employee number.
 *
 * The four properties that would each be a silent defect if they broke: a name signs a person in; an address still does
 * (nobody who existed before names did is locked out); a code is unique inside its branch and free across branches; and an
 * audit entry carries the code the actor had in the branch it happened in.
 */
describe('sign-in name and branch staff code (064)', () => {
  let ctx: SeededContext;
  let token: string;

  const create = (body: Record<string, unknown>) => request(app).post('/api/v1/users').set(bearer(token)).send({ branch_id: ctx.branchId, password: ADMIN_PASSWORD, ...body });
  const signIn = (body: Record<string, unknown>) => request(app).post('/api/v1/auth/login').send({ password: ADMIN_PASSWORD, ...body });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('creates a member with a sign-in name and no e-mail at all, and that name signs them in', async () => {
    const created = await create({ username: 'sara.ali', first_name: 'Sara', last_name: 'Ali', role_ids: [ctx.roles.receptionist] });
    expect(created.status).toBe(201);
    expect(created.body.data.username).toBe('sara.ali');
    // No address was given, so the clinic holds none — never an empty string standing in for one.
    expect(created.body.data.email).toBeNull();

    const signInResult = await signIn({ identifier: 'SARA.Ali' });
    expect(signInResult.status).toBe(200);
    expect(signInResult.body.data.user.email).toBeNull();
  });

  it('still signs in by e-mail, for a person who existed before names did', async () => {
    // A person whose sign-in name is set (the fixture's Owner) signs in with the name…
    const viaName = await signIn({ identifier: 'admin' });
    expect(viaName.status).toBe(200);
    const viaEmail = await signIn({ identifier: ADMIN_EMAIL });
    expect(viaEmail.status).toBe(200);
    // And the field an older client still sends is accepted too.
    const viaLegacyField = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(viaLegacyField.status).toBe(200);
  });

  it('refuses a sign-in name another person already has, and keeps a person with neither name nor address out', async () => {
    const taken = await create({ username: 'sara.ali', first_name: 'Other', last_name: 'Sara', role_ids: [ctx.roles.doctor] });
    expect(taken.status).toBe(409);
    expect((taken.body.error as { field: string }[])?.[0]?.field).toBe('username');

    // A person with neither a sign-in name nor an address cannot be identified at all.
    const nothing = await create({ first_name: 'No', last_name: 'Name', role_ids: [ctx.roles.doctor] });
    expect(nothing.status).toBe(400);
  });

  it('gives a create that names no sign-in name the address’s local part, so an older client keeps working', async () => {
    const created = await create({ email: 'Older.Client@Test.Clinic', first_name: 'Older', last_name: 'Client', role_ids: [ctx.roles.doctor] });
    expect(created.status).toBe(201);
    expect(created.body.data.username).toBe('older.client');
    expect((await signIn({ identifier: 'older.client' })).status).toBe(200);
  });

  /**
   * 064 review (2026-12-31): the person is resolved before the name. A name is unique across the platform, so the person
   * being invited already holds theirs — a name check first answers 409 for exactly the person the invitation branch
   * exists to add, and that 409 is the disclosure the branch was built to avoid (035 §6 rule 32).
   */
  describe('a person who already has an account', () => {
    let person: { id: string };

    beforeAll(async () => {
      // The shared fixture for a second clinic (organisation, main branch, system roles) — not a new create call of this file's own.
      const clinic = await createClinic('Elsewhere Clinic');
      const password_hash = await bcrypt.hash('Elsewhere-Pass9', 4);
      person = await prisma.user.create({
        data: {
          organization_id: clinic.organizationId,
          username: 'huda.saleh',
          branch_id: clinic.branchId,
          email: 'huda@elsewhere.test',
          password_hash,
          first_name: 'Huda',
          last_name: 'Saleh',
          user_roles: { create: [{ role_id: clinic.roles.owner }] },
        },
      });
      // A second person there with no address at all, and a third whose name is theirs alone.
      await prisma.user.create({
        data: {
          organization_id: clinic.organizationId,
          username: 'no.address',
          branch_id: clinic.branchId,
          password_hash,
          first_name: 'No',
          last_name: 'Address',
          user_roles: { create: [{ role_id: clinic.roles.receptionist }] },
        },
      });
      await prisma.user.create({
        data: {
          organization_id: clinic.organizationId,
          username: 'omar.hassan',
          branch_id: clinic.branchId,
          email: 'omar@elsewhere.test',
          password_hash,
          first_name: 'Omar',
          last_name: 'Hassan',
          user_roles: { create: [{ role_id: clinic.roles.doctor }] },
        },
      });
    });

    it('is added as an invitation, carrying their own name — never a 409 for the name', async () => {
      // The Owner types the person's own sign-in name, which is taken platform-wide, and the address in another case.
      const added = await create({ username: 'huda.saleh', email: 'HUDA@elsewhere.test', first_name: 'Huda', last_name: 'Saleh', role_ids: [ctx.roles.doctor] });
      expect(added.status).toBe(201);
      expect(added.body.data.status).toBe('invited');
      expect(added.body.data.username).toBe('huda.saleh');
      // The person, not a second one.
      expect((await prisma.user.findUnique({ where: { id: added.body.data.id } }))?.identity_id).toBe(person.id);
    });

    it('keeps the name the person holds, even when the Owner types another one', async () => {
      const added = await create({ username: 'omar.renamed', email: 'omar@elsewhere.test', first_name: 'Omar', last_name: 'Hassan', role_ids: [ctx.roles.doctor] });
      expect(added.status).toBe(201);
      expect(added.body.data.username).toBe('omar.hassan');
    });

    it('is refused by name when there is no address to invite — the name genuinely cannot be reused', async () => {
      const refused = await create({ username: 'no.address', email: 'fresh@test.clinic', first_name: 'Fresh', last_name: 'Person', role_ids: [ctx.roles.doctor] });
      expect(refused.status).toBe(409);
      expect((refused.body.error as { field: string }[])?.[0]?.field).toBe('username');
    });
  });

  it('treats a blank sign-in name as none, and never invents a random one', async () => {
    // The route refuses a blank name…
    const blank = await create({ username: '   ', first_name: 'Blank', last_name: 'Name', role_ids: [ctx.roles.doctor] });
    expect(blank.status).toBe(400);
    // …and the service, which a caller off the route reaches directly, treats it as absent: with an address it derives the
    // address's local part (never a random `user-<uuid>`), and with neither it refuses. Inside the clinic's own context,
    // because every read the service makes runs under that clinic's row policies.
    const actor = { id: ctx.userId, organization_id: ctx.organizationId };
    const derived = await runAsOrganization(ctx.organizationId, () =>
      userService.createUser(
        { branch_id: ctx.branchId, username: '   ', email: 'blank@test.clinic', password: ADMIN_PASSWORD, first_name: 'Blank', last_name: 'Name', role_ids: [ctx.roles.doctor] },
        actor
      )
    );
    expect(derived.username).toBe('blank');
    // With neither a name nor an address there is nothing to sign in with, and the refusal names the name.
    const refusal = await runAsOrganization(ctx.organizationId, () =>
      userService
        .createUser({ branch_id: ctx.branchId, username: '', password: ADMIN_PASSWORD, first_name: 'No', last_name: 'Name', role_ids: [ctx.roles.doctor] }, actor)
        .catch((error: unknown) => error)
    );
    expect((refusal as { status?: number; messageKey?: string }).status).toBe(400);
    expect((refusal as { messageKey?: string }).messageKey).toBe('errors.validation_error');
    expect(((refusal as { details?: { field: string }[] }).details ?? [])[0]?.field).toBe('username');
  });

  it('refuses an invitation with no address, and never names a person `undefined`', async () => {
    // 064 review (2026-12-31): the invitation link is sent to the address and nowhere else. Off the route, an absent address
    // used to become the literal string `undefined` and a person was created around it.
    const refusal = await runAsOrganization(ctx.organizationId, () =>
      userService
        .inviteUser(
          { first_name: 'No', last_name: 'Address', username: '', role_ids: [ctx.roles.doctor], branch_id: ctx.branchId },
          { id: ctx.userId, organization_id: ctx.organizationId, branch_id: ctx.branchId },
          { ip_address: null, user_agent: null }
        )
        .catch((error: unknown) => error)
    );
    expect((refusal as { status?: number }).status).toBe(400);
    expect(((refusal as { details?: { field: string }[] }).details ?? [])[0]?.field).toBe('email');
    expect(await prisma.user.findFirst({ where: { organization_id: ctx.organizationId, username: 'undefined' } })).toBeNull();
  });

  it('refuses a create with no password, and never hashes the literal `undefined`', async () => {
    // 064 review (2026-12-31, security): `String(body.password)` turned an absent password into the nine characters
    // `undefined` — a member whose password anyone could guess. The service refuses it now, whatever the caller is.
    const actor = { id: ctx.userId, organization_id: ctx.organizationId };
    const refusal = await runAsOrganization(ctx.organizationId, () =>
      userService
        .createUser({ branch_id: ctx.branchId, username: 'no.password', email: 'no.password@test.clinic', first_name: 'No', last_name: 'Password', role_ids: [ctx.roles.doctor] }, actor)
        .catch((error: unknown) => error)
    );
    expect((refusal as { status?: number }).status).toBe(400);
    expect(((refusal as { details?: { field: string }[] }).details ?? [])[0]?.field).toBe('password');
    // Nothing was created, so there is no member to sign in as with a guessable password.
    expect(await prisma.user.findFirst({ where: { organization_id: ctx.organizationId, username: 'no.password' } })).toBeNull();
    expect((await signIn({ identifier: 'no.password', password: 'undefined' })).status).not.toBe(200);
  });

  it('answers a field error, not an exception, when a password is only spaces or nothing at all', async () => {
    // 064 review (2026-12-31, security): a string of spaces is not blank by `length`, and `isStrongPassword` reads `.length`, so a
    // null from a caller off the route threw a TypeError and answered 500. Both are a field error at the service boundary now.
    const actor = { id: ctx.userId, organization_id: ctx.organizationId };
    const spaces = await runAsOrganization(ctx.organizationId, () =>
      userService
        .createUser(
          { branch_id: ctx.branchId, username: 'space.password', email: 'space.password@test.clinic', password: '        ', first_name: 'Space', last_name: 'Password', role_ids: [ctx.roles.doctor] },
          actor
        )
        .catch((error: unknown) => error)
    );
    expect((spaces as { status?: number }).status).toBe(400);
    expect(((spaces as { details?: { field: string }[] }).details ?? [])[0]?.field).toBe('password');
    expect(await prisma.user.findFirst({ where: { organization_id: ctx.organizationId, username: 'space.password' } })).toBeNull();

    // The invitation's own boundary: refused on the field, and refused before the link is looked at.
    const nothing = await userService
      .acceptInvitation('not-a-real-token', null as unknown as string, { user_agent: null, ip_address: null }, { ip_address: null, user_agent: null })
      .catch((error: unknown) => error);
    expect((nothing as { status?: number }).status).toBe(400);
    expect(((nothing as { details?: { field: string }[] }).details ?? [])[0]?.field).toBe('password');
  });

  it('refuses a person with no first or last name, off the route as on it', async () => {
    // 064 review (2026-12-31): the same defect as the absent address, one field over — an invitation interpolated `undefined`
    // into the person's name, and a create reached an insert the column refuses. Both are refused on the field now.
    const actor = { id: ctx.userId, organization_id: ctx.organizationId };
    const noLast = await runAsOrganization(ctx.organizationId, () =>
      userService
        .createUser({ branch_id: ctx.branchId, username: 'no.last', email: 'no.last@test.clinic', password: ADMIN_PASSWORD, first_name: 'No', role_ids: [ctx.roles.doctor] }, actor)
        .catch((error: unknown) => error)
    );
    expect((noLast as { status?: number }).status).toBe(400);
    expect(((noLast as { details?: { field: string }[] }).details ?? [])[0]?.field).toBe('last_name');

    const blankLast = await runAsOrganization(ctx.organizationId, () =>
      userService
        .inviteUser(
          { first_name: 'Blank', last_name: '   ', username: 'blank.last', email: 'blank.last@test.clinic', role_ids: [ctx.roles.doctor], branch_id: ctx.branchId },
          { ...actor, branch_id: ctx.branchId },
          { ip_address: null, user_agent: null }
        )
        .catch((error: unknown) => error)
    );
    expect((blankLast as { status?: number }).status).toBe(400);
    expect(((blankLast as { details?: { field: string }[] }).details ?? [])[0]?.field).toBe('last_name');
    // And nothing was created around a name nobody gave.
    expect(await prisma.user.findFirst({ where: { organization_id: ctx.organizationId, first_name: 'undefined' } })).toBeNull();
    expect(await prisma.user.findFirst({ where: { organization_id: ctx.organizationId, last_name: 'undefined' } })).toBeNull();
  });

  it('gives a name that fits the column when the whole numbering ladder is taken', async () => {
    // 064 review (2026-12-31): the last resort used to return `user-<full uuid>`, 41 characters, against a VARCHAR(40) column and
    // a 40-character cap on the route — the branch that guarantees a name produced one the insert refused. Twenty people on the
    // base exhaust the ladder, which is the only way to reach it.
    //
    // The ladder lives in a clinic of its own: nothing else in this file reads it, so the case leaves no state in the shared
    // fixture whether it passes or fails, and no order in this file can change its answer.
    const ladder = await createClinic('Ladder Clinic');
    const password_hash = 'x';
    for (let n = 1; n <= 20; n += 1) {
      await prisma.user.create({
        data: {
          organization_id: ladder.organizationId,
          branch_id: ladder.branchId,
          username: n === 1 ? 'ladder.person' : `ladder.person-${n}`,
          email: n === 1 ? 'ladder.person@test.clinic' : `ladder.person-${n}@test.clinic`,
          password_hash,
          first_name: 'Ladder',
          last_name: `Person ${n}`,
          user_roles: { create: [{ role_id: ladder.roles.doctor }] },
        },
      });
    }
    const fallback = await identityService.freeSignInName('ladder.person@test.clinic');
    // A UUID without its dashes is 32 hex characters, so the name is 37 — inside the 40 both columns and the route accept.
    expect(fallback).toMatch(/^user-[0-9a-f]{32}$/);
    expect(fallback.length).toBe(37);
    expect(fallback.length).toBeLessThanOrEqual(40);
    // And it is a name the column takes, rather than one the insert refuses.
    const made = await prisma.user.create({
      data: {
        organization_id: ladder.organizationId,
        branch_id: ladder.branchId,
        username: fallback,
        password_hash,
        first_name: 'Fallback',
        last_name: 'Name',
        user_roles: { create: [{ role_id: ladder.roles.doctor }] },
      },
    });
    expect(made.username).toBe(fallback);
  });

  it('derives a free sign-in name from an address, for the paths that create a person without naming them', async () => {
    // The console's first Owner, the CLI and seeds ask the identity module for one (a name is unique across the platform, so
    // only the module that owns the table can answer): the address's local part, numbered when it is taken.
    expect(await identityService.freeSignInName('console.owner@test.clinic')).toBe('console.owner');
    // The shared fixture's Owner already holds `admin`, so the same base is numbered past it.
    expect(await identityService.freeSignInName(ADMIN_EMAIL)).toBe('admin-2');
    // An address with no usable local part still gets a name rather than none.
    expect(await identityService.freeSignInName('@test.clinic')).toMatch(/^user-[0-9a-f]{8}$/);
  });

  it('keeps a staff code unique inside its branch and free in another branch', async () => {
    const otherBranch = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Second', code: 'SECOND' } });
    const first = await create({ username: 'code.one', staff_code: 'R-07', first_name: 'Code', last_name: 'One', role_ids: [ctx.roles.receptionist] });
    expect(first.status).toBe(201);
    expect(first.body.data.staff_codes).toEqual([{ branch_id: ctx.branchId, code: 'R-07' }]);

    // The same code in the same branch is refused — the code answers for one person in that branch.
    const clash = await create({ username: 'code.two', staff_code: 'r-07', first_name: 'Code', last_name: 'Two', role_ids: [ctx.roles.receptionist] });
    expect(clash.status).toBe(409);

    // The same code in another branch is exactly what a per-branch code is for.
    const elsewhere = await create({ username: 'code.three', branch_id: otherBranch.id, staff_code: 'R-07', first_name: 'Code', last_name: 'Three', role_ids: [ctx.roles.receptionist] });
    expect(elsewhere.status).toBe(201);
    expect(elsewhere.body.data.staff_codes).toEqual([{ branch_id: otherBranch.id, code: 'R-07' }]);
  });

  it('refuses a code for a branch the member does not work in', async () => {
    const otherBranch = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Third', code: 'THIRD' } });
    const res = await create({
      username: 'code.four',
      staff_codes: [{ branch_id: otherBranch.id, code: 'X-1' }],
      first_name: 'Code',
      last_name: 'Four',
      role_ids: [ctx.roles.receptionist],
    });
    expect(res.status).toBe(400);
  });

  it('writes the actor’s staff code of that branch into the audit entry, and keeps it after the code changes', async () => {
    // The Owner carries a code in the main branch.
    const own = await request(app)
      .put(`/api/v1/users/${ctx.userId}`)
      .set(bearer(token))
      .send({ staff_codes: [{ branch_id: ctx.branchId, code: 'OWN-01' }] });
    expect(own.status).toBe(200);
    expect(own.body.data.staff_codes).toEqual([{ branch_id: ctx.branchId, code: 'OWN-01' }]);

    // A later operation of the same actor is stamped with it.
    const target = await create({ username: 'stamped.member', first_name: 'Stamped', last_name: 'Member', role_ids: [ctx.roles.doctor] });
    expect(target.status).toBe(201);

    // The entry a write records carries it. Written through the repository the queue's worker uses, so the assertion is
    // about the resolution itself and never about a queue's timing.
    const entry = await auditRepository.create({
      organization_id: ctx.organizationId,
      branch_id: ctx.branchId,
      user_id: ctx.userId,
      action: 'update',
      entity_type: 'user',
      entity_id: ctx.userId,
      description: 'user.updated',
    });
    expect(entry?.actor_staff_code).toBe('OWN-01');

    // Changing the code afterwards does not rewrite what the entry says: the entry is frozen.
    await request(app).put(`/api/v1/users/${ctx.userId}`).set(bearer(token)).send({ staff_codes: [{ branch_id: ctx.branchId, code: 'OWN-99' }] });
    const again = await prisma.auditLog.findUnique({ where: { id: entry!.id } });
    expect(again?.actor_staff_code).toBe('OWN-01');
  });

  it('keeps the employee number apart from the staff code', async () => {
    const created = await create({
      username: 'both.numbers',
      employee_number: 'EMP-100',
      staff_code: 'R-100',
      first_name: 'Both',
      last_name: 'Numbers',
      role_ids: [ctx.roles.receptionist],
    });
    expect(created.status).toBe(201);
    expect(created.body.data.employee_number).toBe('EMP-100');
    expect(created.body.data.staff_codes).toEqual([{ branch_id: ctx.branchId, code: 'R-100' }]);
  });
});
