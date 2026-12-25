import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, ADMIN_PASSWORD, bearer, loginAs } from '../setup/auth';
import { runAsOrganization } from '../../src/shared/request-context';
import { branchAssignments, setBranchAssignments } from '../../src/modules/specialty/specialty.service';
import { listServices } from '../../src/modules/service/service.service';
import bcrypt from 'bcryptjs';

/**
 * 079 WP-12 T079-01 (G43, FR-039, SCALE-02): a branch may carry a subset of the clinic's specialties.
 *
 * The cases are the rules in `data-model.md` §1, each written so that breaking the rule reds it:
 *
 *  - the subset is refused - by the service in a sentence, and by the composite foreign key when the service is bypassed;
 *  - a branch with no rows inherits the clinic's set, so a clinic that never touches this reads what it always read;
 *  - removing a specialty from the clinic removes it from its branches, and a branch that loses its last row inherits again;
 *  - a service naming a specialty the branch does not offer stays in the list and says it is not offered - the assignment
 *    filters what is offered, never what is recorded.
 */
const seedClinic = async (email: string) => {
  const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: `Specialty ${email}`, email, phone: '+201000000040' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN', is_main: true } });
  const roles = await provisionRoles(organization.id);
  await prisma.user.create({
    data: {
      organization_id: organization.id, branch_id: branch.id, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: 'Owner', last_name: 'User', user_roles: { create: [{ role_id: roles.owner }] },
    },
  });
  // A new clinic arrives holding a primary specialty from the setup path; these cases start from a set they name themselves,
  // so what they assert is about the branch and not about what the seed happened to give the clinic.
  await prisma.organizationSpecialty.deleteMany({ where: { organization_id: organization.id } });
  return { organizationId: organization.id, branchId: branch.id };
};

/** A registry specialty, and the clinic's assignment of it. The registry is global; the assignment is the clinic's. */
const specialty = async (slug: string, name: string) =>
  prisma.specialty.upsert({ where: { slug }, create: { slug, name, name_ar: name, status: 'available' }, update: {} });

/** The clinic's assignment of a registry specialty. `is_primary` is left false: the partial unique index allows one primary
 * per organisation and these cases do not care which one it is. */
const assignToClinic = (organizationId: string, specialtyId: string) =>
  prisma.organizationSpecialty.create({ data: { organization_id: organizationId, specialty_id: specialtyId, is_primary: false } });

const asClinic = <T,>(organizationId: string, work: () => Promise<T>) => runAsOrganization(organizationId, work);

/**
 * The caller the service records. Built from the clinic under test rather than written once, so the actor's organisation
 * and the organisation the rows belong to cannot drift apart.
 */
const actorFor = (organizationId: string) => ({ id: '00000000-0000-4000-8000-000000000001', organization_id: organizationId });
const meta = { ip_address: null, user_agent: null };

beforeAll(resetDb);
afterAll(disconnectDb);

describe('a branch carries a subset of the clinic\'s specialties (T079-01)', () => {
  it('refuses a specialty the clinic does not hold, and the database refuses it too', async () => {
    const org = await seedClinic('spec-subset@test.clinic');
    const held = await specialty('subset-held', 'Held');
    const foreign = await specialty('subset-foreign', 'Foreign');
    await assignToClinic(org.organizationId, held.id);

    // The service refuses it in a sentence the caller can act on.
    await expect(
      asClinic(org.organizationId, () => setBranchAssignments(org.organizationId, org.branchId, [held.id, foreign.id], actorFor(org.organizationId), meta))
    ).rejects.toMatchObject({ status: 422, messageKey: 'errors.branch_specialty_not_assigned' });

    // And the key refuses it when the service is bypassed entirely - the check is the readable refusal, not the guarantee.
    await expect(
      prisma.branchSpecialty.create({ data: { organization_id: org.organizationId, branch_id: org.branchId, specialty_id: foreign.id } })
    ).rejects.toMatchObject({ code: 'P2003' });

    const after = await asClinic(org.organizationId, () => branchAssignments(org.organizationId, org.branchId));
    expect(after.inherited).toBe(true);
  });

  it('offers the clinic\'s set while the branch has none of its own, and its own once it has', async () => {
    const org = await seedClinic('spec-inherit@test.clinic');
    const dental = await specialty('inherit-dental', 'Dentistry');
    const derm = await specialty('inherit-derm', 'Dermatology');
    await assignToClinic(org.organizationId, dental.id);
    await assignToClinic(org.organizationId, derm.id);

    const inherited = await asClinic(org.organizationId, () => branchAssignments(org.organizationId, org.branchId));
    expect(inherited.inherited).toBe(true);
    expect(inherited.offered.map((s) => s.slug).sort()).toEqual(['inherit-dental', 'inherit-derm']);

    const own = await asClinic(org.organizationId, () => setBranchAssignments(org.organizationId, org.branchId, [dental.id], actorFor(org.organizationId), meta));
    expect(own.inherited).toBe(false);
    expect(own.offered.map((s) => s.slug)).toEqual(['inherit-dental']);

    // Clearing it is how a branch goes back to inheriting; there is no "offer nothing" state.
    const cleared = await asClinic(org.organizationId, () => setBranchAssignments(org.organizationId, org.branchId, [], actorFor(org.organizationId), meta));
    expect(cleared.inherited).toBe(true);
    expect(cleared.offered.map((s) => s.slug).sort()).toEqual(['inherit-dental', 'inherit-derm']);
  });

  it('removes the branch row when the clinic drops the specialty, and the branch inherits again', async () => {
    const org = await seedClinic('spec-cascade@test.clinic');
    const dental = await specialty('cascade-dental', 'Dentistry');
    const derm = await specialty('cascade-derm', 'Dermatology');
    await assignToClinic(org.organizationId, dental.id);
    await assignToClinic(org.organizationId, derm.id);
    await asClinic(org.organizationId, () => setBranchAssignments(org.organizationId, org.branchId, [dental.id], actorFor(org.organizationId), meta));

    // The clinic drops dentistry: the branch's row goes with it, in the deleting statement's own transaction.
    await prisma.organizationSpecialty.delete({ where: { organization_id_specialty_id: { organization_id: org.organizationId, specialty_id: dental.id } } });
    expect(await prisma.branchSpecialty.count({ where: { branch_id: org.branchId } })).toBe(0);

    const after = await asClinic(org.organizationId, () => branchAssignments(org.organizationId, org.branchId));
    expect(after.inherited).toBe(true);
    expect(after.offered.map((s) => s.slug)).toEqual(['cascade-derm']);
  });

  it('keeps a service whose specialty the branch does not offer, and marks it not offered', async () => {
    const org = await seedClinic('spec-services@test.clinic');
    const dental = await specialty('services-dental', 'Dentistry');
    const derm = await specialty('services-derm', 'Dermatology');
    await assignToClinic(org.organizationId, dental.id);
    await assignToClinic(org.organizationId, derm.id);
    await prisma.service.createMany({ data: [
      { organization_id: org.organizationId, branch_id: org.branchId, name: 'Filling', duration: 45, default_price: 400, specialty: 'services-dental' },
      { organization_id: org.organizationId, branch_id: org.branchId, name: 'Skin check', duration: 20, default_price: 250, specialty: 'services-derm' },
      { organization_id: org.organizationId, branch_id: org.branchId, name: 'Consultation', duration: 15, default_price: 100 },
    ] });
    await asClinic(org.organizationId, () => setBranchAssignments(org.organizationId, org.branchId, [dental.id], actorFor(org.organizationId), meta));

    const listed = await asClinic(org.organizationId, () => listServices({}, { branch_id: org.branchId, organization_id: org.organizationId }));
    const byName = new Map(listed.items.map((item) => [item.name, item]));

    // Readable, with its price: history and money are never hidden by an assignment.
    expect(byName.get('Skin check')).toMatchObject({ default_price: '250.00', offered: false });
    expect(byName.get('Filling')).toMatchObject({ offered: true });
    // A service that names no specialty is always offered.
    expect(byName.get('Consultation')).toMatchObject({ offered: true });
  });

  it('answers through the route, and refuses a foreign branch as not found', async () => {
    const org = await seedClinic('spec-route@test.clinic');
    const dental = await specialty('route-dental', 'Dentistry');
    await assignToClinic(org.organizationId, dental.id);

    const token = await loginAs(app, 'spec-route@test.clinic');
    const read = await request(app).get(`/api/v1/branches/${org.branchId}/specialties`).set(bearer(token));
    expect(read.status).toBe(200);
    expect(read.body.data).toMatchObject({ branch_id: org.branchId, inherited: true });

    const write = await request(app).put(`/api/v1/branches/${org.branchId}/specialties`).set(bearer(token)).send({ specialty_ids: [dental.id] });
    expect(write.status).toBe(200);
    expect(write.body.data.offered.map((s: { slug: string }) => s.slug)).toEqual(['route-dental']);

    // A branch id from another clinic is not found rather than forbidden - it does not exist here.
    const other = await seedClinic('spec-route-other@test.clinic');
    const foreignBranch = await request(app).get(`/api/v1/branches/${other.branchId}/specialties`).set(bearer(token));
    expect(foreignBranch.status).toBe(404);
  });
});
