import fs from 'fs';
import { putFresh } from '../setup/fresh-put';
import path from 'path';
import request from 'supertest';
import { randomUUID } from 'crypto';
import app from '../../src/app';
import { env } from '../../src/config/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { IMAGE_UPLOAD_MAX_BYTES } from '../../src/shared/images';
import { jpeg, png } from '../documents/fixtures';
import { COUNTRIES, countryOf, isCountryCode } from '../../src/shared/countries';
import { createAppointment, seedCycleContext, type CycleContext } from '../cycle/fixtures';

// #518: an upload is now decoded before it is stored, so a signature followed by filler is refused as
// `image.invalid_type` - correctly, since no decoder can read it. The valid-image fixtures are the real 8x8
// encodings from the documents fixtures; only the deliberately invalid ones stay local.
const gif = () => Buffer.from('GIF89a----', 'ascii');
const pdf = () => Buffer.from('%PDF-1.4\n1 0 obj\n<< >>\nendobj\n%%EOF');

const stored = (key: string) => path.join(env.UPLOAD_DIR, key);
const reference = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/countries-reference.json'), 'utf8')) as {
  count: number;
  countries: { code: string; name: string; name_ar: string }[];
};

/**
 * 021 US18 (FR-115, FR-116; MVP v1.16 §6 rule 13, §7 rule 12 and `Patient.nationality`, §21 edge case 8; research
 * R33): people's details. Staff: an employee number unique within the organisation, a default room of the user's
 * branch and an uploaded photo (Users Write, or the user themself). Patients: a nationality from the ISO 3166-1 list and
 * an uploaded photo (Patients Update; read with Patients Read). Images follow the US17 rules — JPEG or PNG, at most
 * 2 MB, checked from their own bytes; a refused upload keeps the previous image; a replacement is audited.
 */
describe('countries (shared/countries.ts)', () => {
  it('holds the 249 ISO 3166-1 alpha-2 codes with English and Arabic names, as the shared fixture', () => {
    expect(reference.count).toBe(249);
    expect(COUNTRIES).toEqual(reference.countries);
    expect(new Set(COUNTRIES.map((c) => c.code)).size).toBe(249);
    expect(COUNTRIES.every((c) => /^[A-Z]{2}$/.test(c.code) && c.name.length > 0 && /[؀-ۿ]/.test(c.name_ar))).toBe(true);
  });

  it('knows a code only in upper case, and not the reserved or user-assigned ones', () => {
    expect(countryOf('SA')).toMatchObject({ name: 'Saudi Arabia', name_ar: 'المملكة العربية السعودية' });
    expect(isCountryCode('EG')).toBe(true);
    for (const code of ['sa', 'ZZ', 'XK', 'EU', 'UK', 'Saudi', '', null]) expect(isCountryCode(code)).toBe(false);
  });
});

let ctx: CycleContext;
let admin: string;

beforeAll(async () => {
  await resetDb();
  await startAudit();
  ctx = await seedCycleContext(app);
  admin = (await createUserWithRoles(app, ctx, ['admin'])).token;
});
afterAll(disconnectDb);

describe('staff details (PUT /users/:id, POST /users)', () => {
  let roomMain: string;
  let roomNorth: string;
  let northBranch: string;

  const put = (token: string, id: string, body: Record<string, unknown>) => request(app).put(`/api/v1/users/${id}`).set(bearer(token)).send(body);
  const employeeNumber = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id } })).employee_number;

  beforeAll(async () => {
    roomMain = (await prisma.room.create({ data: { branch_id: ctx.branchId, name: 'Chair 3' } })).id;
    northBranch = (await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NORTH' } })).id;
    roomNorth = (await prisma.room.create({ data: { branch_id: northBranch, name: 'North chair' } })).id;
  });

  it('sets an employee number and a default room of the user’s branch; both are returned and audited', async () => {
    const res = await put(admin, ctx.doctor.id, { employee_number: ' EMP-001 ', default_room_id: roomMain });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ employee_number: 'EMP-001', default_room_id: roomMain, default_room: { id: roomMain, name: 'Chair 3' } });
    const entry = await waitForAudit({ action: 'update', entity_type: 'user', entity_id: ctx.doctor.id, changes: { path: ['employee_number', 'after'], equals: 'EMP-001' } });
    expect(entry.changes).toMatchObject({ employee_number: { before: null, after: 'EMP-001' }, default_room_id: { before: null, after: roomMain } });
  });

  it('refuses an employee number already used in the organisation with 409 user.employee_number_taken', async () => {
    const res = await put(admin, ctx.otherDoctor.id, { employee_number: 'EMP-001' });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('user.employee_number_taken'));
    expect(await employeeNumber(ctx.otherDoctor.id)).toBeNull();

    const created = await request(app)
      .post('/api/v1/users')
      .set(bearer(ctx.ownerToken))
      .send({ branch_id: ctx.branchId, email: 'new-staff@test.clinic', password: 'Password123', first_name: 'New', last_name: 'Staff', role_ids: [ctx.roles.assistant], employee_number: 'EMP-001' });
    expect(created.status).toBe(409);
    expect(created.body.message).toBe(msg('user.employee_number_taken'));
  });

  it('lets the same user keep their number, another organisation use it, and a cleared number be taken again', async () => {
    expect((await put(admin, ctx.doctor.id, { employee_number: 'EMP-001', specialty: 'Endodontics' })).status).toBe(200);

    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other clinic' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Main', code: 'MAIN' } });
    await prisma.user.create({
      data: { organization_id: other.id, branch_id: otherBranch.id, email: 'emp777@other.clinic', password_hash: 'x', first_name: 'A', last_name: 'B', employee_number: 'EMP-777' },
    });
    expect((await put(admin, ctx.otherDoctor.id, { employee_number: 'EMP-777' })).status).toBe(200);

    expect((await put(admin, ctx.doctor.id, { employee_number: null })).body.data.employee_number).toBeNull();
    expect((await put(admin, ctx.otherDoctor.id, { employee_number: 'EMP-001' })).status).toBe(200);
    // An empty number is no number (never a second "" in the organisation).
    expect((await put(admin, ctx.doctor.id, { employee_number: '  ' })).body.data.employee_number).toBeNull();
    expect((await put(admin, ctx.receptionist.id, { employee_number: '' })).body.data.employee_number).toBeNull();
  });

  it('refuses an employee number over 30 characters', async () => {
    const res = await put(admin, ctx.doctor.id, { employee_number: 'E'.repeat(31) });
    expect(res.status).toBe(400);
    expect((res.body.error as { field: string }[]).map((e) => e.field)).toEqual(['employee_number']);
  });

  it.each([
    ['a room of another branch', () => roomNorth],
    ['an unknown room', () => randomUUID()],
  ])('refuses %s as the default room with 422 user.room_other_branch', async (_label, room) => {
    const res = await put(admin, ctx.doctor.id, { default_room_id: room() });
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(msg('user.room_other_branch'));
    expect(res.body.error).toEqual([{ field: 'default_room_id', message: msg('user.room_other_branch') }]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ctx.doctor.id } })).default_room_id).toBe(roomMain);
  });

  it('checks the room against the branch the user moves to; moving without a room clears the old one', async () => {
    expect((await put(admin, ctx.otherDoctor.id, { branch_id: northBranch, default_room_id: roomMain })).status).toBe(422);
    const moved = await put(admin, ctx.otherDoctor.id, { branch_id: northBranch, default_room_id: roomNorth });
    expect(moved.status).toBe(200);
    expect(moved.body.data).toMatchObject({ branch_id: northBranch, default_room: { id: roomNorth, name: 'North chair' } });
    const back = await put(admin, ctx.otherDoctor.id, { branch_id: ctx.branchId });
    expect(back.status).toBe(200);
    expect(back.body.data).toMatchObject({ branch_id: ctx.branchId, default_room_id: null, default_room: null });
  });

  it('no longer accepts a free-text photo (422 user.avatar_upload_only)', async () => {
    const res = await put(admin, ctx.doctor.id, { avatar: 'https://example.com/me.png' });
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(msg('user.avatar_upload_only'));
    expect(res.body.error).toEqual([{ field: 'avatar', message: msg('user.avatar_upload_only') }]);
  });

  it('needs Users Write (Owner and Admin, §20)', async () => {
    for (const token of [ctx.doctor.token, ctx.receptionist.token, ctx.accountant.token]) {
      expect((await put(token, ctx.doctor.id, { employee_number: 'EMP-900' })).status).toBe(403);
    }
  });
});

describe('staff photo (POST /users/:id/avatar, POST /users/me/avatar, GET /users/:id/avatar)', () => {

  const upload = (token: string, id: string, file?: { buffer: Buffer; name: string }) => {
    const req = request(app).post(`/api/v1/users/${id}/avatar`).set(bearer(token));
    return file ? req.attach('file', file.buffer, file.name) : req.send({});
  };
  const uploadOwn = (token: string, file?: { buffer: Buffer; name: string }) => {
    const req = request(app).post('/api/v1/users/me/avatar').set(bearer(token));
    return file ? req.attach('file', file.buffer, file.name) : req.send({});
  };
  const read = (token: string, id: string) => request(app).get(`/api/v1/users/${id}/avatar`).set(bearer(token));
  const avatarOf = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id } })).avatar;

  it('answers 404 while the user has no photo (cards show initials)', async () => {
    const res = await read(ctx.receptionist.token, ctx.doctor.id);
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ status: 'error', message: msg('user.avatar_missing') });
  });

  it('lets Users Write upload a staff photo; every member of the organisation reads it', async () => {
    const res = await upload(ctx.ownerToken, ctx.doctor.id, { buffer: png(), name: 'doctor.png' });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(msg('messages.user_avatar_updated'));
    const key = res.body.data.avatar as string;
    expect(key.startsWith(`images/${ctx.organizationId}/avatar/${ctx.doctor.id}-`)).toBe(true);
    expect(res.body.data.avatar_url).toMatch(new RegExp(`^/users/${ctx.doctor.id}/avatar\\?v=[0-9a-f]{12}$`));
    expect(res.body.data.password_hash).toBeUndefined();
    expect(fs.readFileSync(stored(key)).equals(png())).toBe(true);

    for (const token of [ctx.ownerToken, ctx.doctor.token, ctx.otherDoctor.token, ctx.receptionist.token, ctx.accountant.token]) {
      const image = await read(token, ctx.doctor.id);
      expect(image.status).toBe(200);
      expect(image.headers['content-type']).toBe('image/png');
      expect(image.headers['cache-control']).toBe('private, max-age=300');
    }
    // The users list carries where to read it.
    const list = await request(app).get('/api/v1/users').set(bearer(ctx.ownerToken));
    expect(list.body.data.find((u: { id: string }) => u.id === ctx.doctor.id).avatar_url).toBe(res.body.data.avatar_url);
  });

  it('replaces the photo: the update is audited and the previous file removed; the URL changes with it', async () => {
    const previous = (await avatarOf(ctx.doctor.id)) as string;
    const before = (await request(app).get(`/api/v1/users/${ctx.doctor.id}`).set(bearer(ctx.ownerToken))).body.data.avatar_url;
    const res = await upload(ctx.ownerToken, ctx.doctor.id, { buffer: jpeg(), name: 'doctor.jpg' });
    expect(res.status).toBe(200);
    const next = res.body.data.avatar as string;
    expect(next.endsWith('.jpg')).toBe(true);
    expect(res.body.data.avatar_url).not.toBe(before);
    expect(fs.existsSync(stored(previous))).toBe(false);
    const entry = await waitForAudit({ action: 'update', entity_type: 'user', entity_id: ctx.doctor.id, changes: { path: ['avatar', 'after'], equals: next } });
    expect(entry.changes).toMatchObject({ avatar: { before: previous, after: next } });
  });

  it('lets any user upload their own photo through /users/me/avatar (audited by the service)', async () => {
    const res = await uploadOwn(ctx.receptionist.token, { buffer: png(), name: 'me.png' });
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(ctx.receptionist.id);
    const key = res.body.data.avatar as string;
    expect(key.startsWith(`images/${ctx.organizationId}/avatar/${ctx.receptionist.id}-`)).toBe(true);
    const entry = await waitForAudit({ action: 'update', entity_type: 'user', entity_id: ctx.receptionist.id, changes: { path: ['avatar', 'after'], equals: key } });
    expect(entry.user_id).toBe(ctx.receptionist.id);
    expect((await read(ctx.doctor.token, ctx.receptionist.id)).status).toBe(200);
    // The session carries the photo's address for the user menu.
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'receptionist-cycle@test.clinic', password: 'Password123' });
    expect(login.body.data.user.avatar_url).toBe(res.body.data.avatar_url);
  });

  it("refuses another user's photo without Users Write — the own route is the way (403)", async () => {
    expect((await upload(ctx.doctor.token, ctx.doctor.id, { buffer: png(), name: 'me.png' })).status).toBe(403);
    expect((await upload(ctx.receptionist.token, ctx.doctor.id, { buffer: png(), name: 'x.png' })).status).toBe(403);
  });

  it.each([
    ['a GIF', gif(), 'me.gif', 'image.invalid_type'],
    ['a PDF named .jpg', pdf(), 'me.jpg', 'image.invalid_type'],
    // #518: a photograph over the stored ceiling is resized and stored, not refused - that is the point of the resize. What is
    // refused here is a file larger than the upload itself allows, which never reaches a decoder.
    ['21 MB', Buffer.alloc(IMAGE_UPLOAD_MAX_BYTES + 1, 1), 'huge.jpg', 'image.too_large'],
  ])('refuses %s with 422 and keeps the previous photo', async (_label, buffer, name, key) => {
    for (const send of [() => upload(ctx.ownerToken, ctx.doctor.id, { buffer, name }), () => uploadOwn(ctx.doctor.token, { buffer, name })]) {
      const before = await avatarOf(ctx.doctor.id);
      const res = await send();
      expect(res.status).toBe(422);
      expect(res.body.message).toBe(msg(key));
      expect(await avatarOf(ctx.doctor.id)).toBe(before);
    }
  });

  it('asks for the file', async () => {
    for (const res of [await upload(ctx.ownerToken, ctx.doctor.id), await uploadOwn(ctx.doctor.token)]) {
      expect(res.status).toBe(400);
      expect((res.body.error as { field: string }[]).map((e) => e.field)).toEqual(['file']);
    }
  });

  it("hides another organisation's users", async () => {
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other clinic' } });
    const branch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Main', code: 'MAIN' } });
    const stranger = await prisma.user.create({ data: { organization_id: other.id, branch_id: branch.id, email: 'stranger@other.clinic', password_hash: 'x', first_name: 'S', last_name: 'T' } });
    expect((await read(ctx.ownerToken, stranger.id)).status).toBe(404);
    expect((await upload(ctx.ownerToken, stranger.id, { buffer: png(), name: 'x.png' })).status).toBe(404);
  });
});

describe('patient nationality and photo (POST/PUT /patients, POST/GET /patients/:id/photo)', () => {
  const register = (token: string, body: Record<string, unknown>) =>
    request(app)
      .post('/api/v1/patients')
      .set(bearer(token))
      .send({ branch_id: ctx.branchId, first_name: 'Nada', last_name: 'Saleh', gender: 'female', date_of_birth: '1988-02-03', ...body });
  const edit = (token: string, id: string, body: Record<string, unknown>) => putFresh(app, `/api/v1/patients/${id}`, token, body);
  const upload = (token: string, id: string, file?: { buffer: Buffer; name: string }) => {
    const req = request(app).post(`/api/v1/patients/${id}/photo`).set(bearer(token));
    return file ? req.attach('file', file.buffer, file.name) : req.send({});
  };
  const read = (token: string, id: string) => request(app).get(`/api/v1/patients/${id}/photo`).set(bearer(token));
  const photoKey = async (id: string) => (await prisma.patient.findUniqueOrThrow({ where: { id } })).photo_key;

  it('registers and edits the nationality from the country list (codes in any case are stored upper case)', async () => {
    const created = await register(ctx.receptionist.token, { phone: '+966500005101', nationality: 'SA' });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ nationality: 'SA', photo_key: null, photo_url: null });
    const id = created.body.data.id as string;

    expect((await edit(ctx.receptionist.token, id, { nationality: 'eg' })).body.data.nationality).toBe('EG');
    const read = await request(app).get(`/api/v1/patients/${id}`).set(bearer(ctx.doctor.token));
    expect(read.body.data).toMatchObject({ nationality: 'EG', photo_url: null });
    expect((await edit(ctx.receptionist.token, id, { nationality: null })).body.data.nationality).toBeNull();
    expect((await edit(ctx.receptionist.token, id, { nationality: '' })).body.data.nationality).toBeNull();
  });

  it.each(['ZZ', 'XK', 'Saudi Arabia', 'S1'])('refuses %s with 422 patient.nationality_unknown', async (value) => {
    const created = await register(ctx.receptionist.token, { phone: `+9665000052${String(value.length).padStart(2, '0')}`, nationality: value });
    expect(created.status).toBe(422);
    expect(created.body.message).toBe(msg('patient.nationality_unknown'));
    expect(created.body.error).toEqual([{ field: 'nationality', message: msg('patient.nationality_unknown') }]);

    const res = await edit(ctx.receptionist.token, ctx.patientId, { nationality: value });
    expect(res.status).toBe(422);
    expect((await prisma.patient.findUniqueOrThrow({ where: { id: ctx.patientId } })).nationality).toBeNull();
  });

  it('answers 404 while the patient has no photo', async () => {
    const res = await read(ctx.doctor.token, ctx.patientId);
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ status: 'error', message: msg('patient.photo_missing') });
  });

  it('lets Patients Update upload the photo; every Patients Read role reads it; the record carries its URL', async () => {
    const res = await upload(ctx.receptionist.token, ctx.patientId, { buffer: jpeg(), name: 'sara.jpg' });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(msg('messages.patient_photo_updated'));
    const key = res.body.data.photo_key as string;
    expect(key.startsWith(`images/${ctx.organizationId}/photo/${ctx.patientId}-`)).toBe(true);
    expect(res.body.data.photo_url).toMatch(new RegExp(`^/patients/${ctx.patientId}/photo\\?v=[0-9a-f]{12}$`));
    expect(res.body.data.phone_normalized).toBeUndefined();
    expect(fs.readFileSync(stored(key)).equals(jpeg())).toBe(true);

    for (const token of [ctx.ownerToken, ctx.doctor.token, ctx.receptionist.token, ctx.accountant.token]) {
      const image = await read(token, ctx.patientId);
      expect(image.status).toBe(200);
      expect(image.headers['content-type']).toBe('image/jpeg');
      expect(image.headers['cache-control']).toBe('private, max-age=300');
    }
    const profile = await request(app).get(`/api/v1/patients/${ctx.patientId}`).set(bearer(ctx.doctor.token));
    expect(profile.body.data.photo_url).toBe(res.body.data.photo_url);
    const summary = await request(app).get(`/api/v1/patients/${ctx.patientId}/summary`).set(bearer(ctx.receptionist.token));
    expect(summary.body.data.patient.photo_url).toBe(res.body.data.photo_url);
  });

  it('replaces the photo: the update of the patient is audited and the previous file removed', async () => {
    const previous = (await photoKey(ctx.patientId)) as string;
    const res = await upload(ctx.ownerToken, ctx.patientId, { buffer: png(), name: 'sara.png' });
    expect(res.status).toBe(200);
    const next = res.body.data.photo_key as string;
    expect(fs.existsSync(stored(previous))).toBe(false);
    const entry = await waitForAudit({ action: 'update', entity_type: 'patient', entity_id: ctx.patientId, changes: { path: ['photo_key', 'after'], equals: next } });
    expect(entry.changes).toMatchObject({ photo_key: { before: previous, after: next } });
  });

  it('needs Patients Update to upload (assistant and accountant refused, §20)', async () => {
    const assistant = (await createUserWithRoles(app, ctx, ['assistant'])).token;
    expect((await upload(ctx.doctor.token, ctx.patientId, { buffer: png(), name: 'doctor.png' })).status).toBe(200);
    expect((await upload(ctx.receptionist.token, ctx.patientId, { buffer: png(), name: 'desk.png' })).status).toBe(200);
    for (const token of [assistant, ctx.accountant.token]) {
      expect((await upload(token, ctx.patientId, { buffer: png(), name: 'x.png' })).status).toBe(403);
    }
  });

  it.each([
    ['a GIF', gif(), 'p.gif', 'image.invalid_type'],
    ['a PDF named .png', pdf(), 'p.png', 'image.invalid_type'],
    // #518: see the staff-photo table above - the ceiling that refuses an upload is the upload's own, not the stored one.
    ['21 MB', Buffer.alloc(IMAGE_UPLOAD_MAX_BYTES + 1, 1), 'huge.jpg', 'image.too_large'],
  ])('refuses %s with 422 and keeps the previous photo', async (_label, buffer, name, key) => {
    const before = await photoKey(ctx.patientId);
    const res = await upload(ctx.receptionist.token, ctx.patientId, { buffer, name });
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(msg(key));
    expect(await photoKey(ctx.patientId)).toBe(before);
    expect(fs.existsSync(stored(before as string))).toBe(true);
  });

  it('cannot be set through the patient record', async () => {
    const before = await photoKey(ctx.patientId);
    expect((await edit(ctx.receptionist.token, ctx.patientId, { photo_key: 'images/x/photo/y.png', city: 'Jeddah' })).status).toBe(200);
    expect(await photoKey(ctx.patientId)).toBe(before);
  });

  it("hides another organisation's patients", async () => {
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Third clinic' } });
    const branch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Main', code: 'MAIN' } });
    const stranger = await prisma.patient.create({ data: { branch_id: branch.id, patient_number: 'P-X-1', first_name: 'S', last_name: 'T', phone: '+966500005999' } });
    expect((await read(ctx.ownerToken, stranger.id)).status).toBe(404);
    expect((await upload(ctx.ownerToken, stranger.id, { buffer: png(), name: 'x.png' })).status).toBe(404);
  });

  it("puts the photos, the nationality and the treating doctor's details on the Today board's cards (§8 rule 19)", async () => {
    const room = await prisma.room.create({ data: { branch_id: ctx.branchId, name: 'Chair 7' } });
    await prisma.patient.update({ where: { id: ctx.patientId }, data: { nationality: 'JO' } });
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { specialty: 'Endodontics', default_room_id: room.id } });
    const appointment = await createAppointment(ctx, { status: 'checked_in' });

    const board = await request(app).get('/api/v1/appointments/today').set(bearer(ctx.receptionist.token));
    expect(board.status).toBe(200);
    const card = (board.body.data.cards as { appointment: { id: string }; patient: Record<string, unknown>; provider: Record<string, unknown> }[]).find(
      (c) => c.appointment.id === appointment.id
    )!;
    const doctor = await prisma.user.findUniqueOrThrow({ where: { id: ctx.doctor.id } });
    expect(card.patient).toMatchObject({ nationality: 'JO', photo_url: expect.stringMatching(new RegExp(`^/patients/${ctx.patientId}/photo\\?v=`)) });
    expect(card.provider).toMatchObject({
      id: ctx.doctor.id,
      specialty: 'Endodontics',
      default_room: { id: room.id, name: 'Chair 7' },
      photo_url: doctor.avatar ? expect.stringMatching(new RegExp(`^/users/${ctx.doctor.id}/avatar\\?v=`)) : null,
    });
  });
});
