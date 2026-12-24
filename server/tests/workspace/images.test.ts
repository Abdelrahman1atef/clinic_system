import { randomBytes } from 'crypto';
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import sharp from 'sharp';
import app from '../../src/app';
import { env } from '../../src/config/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { ADMIN_EMAIL, ADMIN_PASSWORD, bearer, createUserWithRoles, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { IMAGE_MAX_BYTES, IMAGE_MAX_EDGE, IMAGE_UPLOAD_MAX_BYTES, imageKey, isImageKey, readImage, removeImage, storeImage } from '../../src/shared/images';

// #518: the pictures come from the shared fixtures, which are real 8x8 images. A signature followed by a few bytes was enough
// while an upload was judged on its signature alone; the resize now decodes every image, and a file that only looks like one is
// refused - correctly - so a fixture that is not an image would be testing the refusal rather than the upload.
import { gif, jpeg, pdf, png } from '../documents/fixtures';

const stored = (key: string) => path.join(env.UPLOAD_DIR, key);

/**
 * 021 US17 (FR-112; MVP v1.16 §5 Organization `logo`, §21 edge case 8; research R33): the organisation's logo is an
 * uploaded JPEG or PNG of at most 2 MB, stored through the storage port and streamed to any signed-in member. The
 * image helper is generic — US18 stores staff and patient photos with it.
 */
describe('shared/images', () => {
  it('builds a key per organisation, owner kind and owner', () => {
    const key = imageKey({ organizationId: 'org-1', kind: 'avatar', ownerId: 'user-1', ext: '.png' });
    expect(key).toMatch(/^images\/org-1\/avatar\/user-1-[0-9a-f-]{36}\.png$/);
    expect(isImageKey(key)).toBe(true);
    // Before 021 the column held free text (a URL): never treated as a stored image.
    expect(isImageKey('https://example.com/logo.png')).toBe(false);
    expect(isImageKey(null)).toBe(false);
  });

  it('stores, reads back and removes an image; refuses other formats and sizes with 422', async () => {
    const key = await storeImage({ organizationId: 'org-x', kind: 'photo', ownerId: 'patient-1', file: { buffer: png() } });
    expect(key.startsWith('images/org-x/photo/patient-1-')).toBe(true);
    const opened = await readImage(key);
    expect(opened?.mimeType).toBe('image/png');
    expect(opened?.size).toBe(png().length);
    const chunks: Buffer[] = [];
    for await (const chunk of opened!.stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(png())).toBe(true);
    await removeImage(key);
    expect(await readImage(key)).toBeNull();
    // Removing twice (or a key that never existed) is not an error.
    await expect(removeImage(key)).resolves.toBeUndefined();

    await expect(storeImage({ organizationId: 'o', kind: 'logo', ownerId: 'o', file: { buffer: pdf() } })).rejects.toMatchObject({
      status: 422,
      messageKey: 'image.invalid_type',
    });
    await expect(storeImage({ organizationId: 'o', kind: 'logo', ownerId: 'o', file: { buffer: jpeg(IMAGE_MAX_BYTES + 1) } })).rejects.toMatchObject({
      status: 422,
      messageKey: 'image.too_large',
    });
  });
});

describe('organisation logo (POST/GET /organizations/:id/logo)', () => {
  let ctx: SeededContext;
  let owner: string;
  let admin: string;
  let doctor: string;
  let receptionist: string;
  let accountant: string;

  const upload = (token: string, file?: { buffer: Buffer; name: string }, organizationId = ctx.organizationId) => {
    const req = request(app).post(`/api/v1/organizations/${organizationId}/logo`).set(bearer(token));
    return file ? req.attach('file', file.buffer, file.name) : req.send({});
  };
  const logo = (token: string, organizationId = ctx.organizationId) => request(app).get(`/api/v1/organizations/${organizationId}/logo`).set(bearer(token));
  const currentKey = async () => (await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).logo;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    owner = await loginAs(app);
    admin = (await createUserWithRoles(app, ctx, ['admin'])).token;
    doctor = (await createUserWithRoles(app, ctx, ['doctor'])).token;
    receptionist = (await createUserWithRoles(app, ctx, ['receptionist'])).token;
    accountant = (await createUserWithRoles(app, ctx, ['accountant'])).token;
  });
  afterAll(disconnectDb);

  it('answers 404 while the organisation has no logo (the bar shows the name)', async () => {
    const res = await logo(receptionist);
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ status: 'error', message: msg('organization.logo_missing') });
  });

  it('carries the organisation name in the login payload for the bar', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { name_ar: 'عيادة الاختبار' } });
    const res = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(res.body.data.user.organization).toMatchObject({ id: ctx.organizationId, name: 'Test Clinic', name_ar: 'عيادة الاختبار' });
  });

  it('lets the Owner upload a PNG; every member reads it back as an image', async () => {
    const res = await upload(owner, { buffer: png(), name: 'logo.png' });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(msg('messages.organization_logo_updated'));
    const key = res.body.data.logo as string;
    expect(key.startsWith(`images/${ctx.organizationId}/logo/${ctx.organizationId}-`)).toBe(true);
    expect(res.body.data.logo_url).toBe(`/organizations/${ctx.organizationId}/logo`);
    expect(fs.readFileSync(stored(key)).equals(png())).toBe(true);

    for (const token of [owner, admin, doctor, receptionist, accountant]) {
      const read = await logo(token);
      expect(read.status).toBe(200);
      expect(read.headers['content-type']).toBe('image/png');
      expect(read.headers['cache-control']).toBe('private, max-age=300');
      expect(Buffer.from(read.body).equals(png())).toBe(true);
    }
  });

  it('replaces the logo: the update is audited and the previous file is removed', async () => {
    const previous = (await currentKey()) as string;
    const res = await upload(owner, { buffer: jpeg(), name: 'new-logo.jpg' });
    expect(res.status).toBe(200);
    const next = res.body.data.logo as string;
    expect(next).not.toBe(previous);
    expect(next.endsWith('.jpg')).toBe(true);
    expect(fs.existsSync(stored(previous))).toBe(false);
    expect(fs.existsSync(stored(next))).toBe(true);

    const entry = await waitForAudit({ action: 'update', entity_type: 'organization', entity_id: ctx.organizationId, changes: { path: ['logo', 'after'], equals: next } });
    expect(entry.changes).toMatchObject({ logo: { before: previous, after: next } });

    const read = await logo(doctor);
    expect(read.headers['content-type']).toBe('image/jpeg');
  });

  it.each([
    ['a GIF', gif(), 'logo.gif', 'image.invalid_type'],
    ['a PDF named .png', pdf(), 'logo.png', 'image.invalid_type'],
  ])('refuses %s with 422 and keeps the previous logo', async (_label, buffer, name, key) => {
    const before = await currentKey();
    const res = await upload(owner, { buffer, name });
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(msg(key));
    expect(await currentKey()).toBe(before);
    expect(fs.existsSync(stored(before as string))).toBe(true);
  });

  it('brings a phone photograph under the stored ceiling instead of refusing it, and refuses one the upload cannot carry', async () => {
    // #516/#518: the 2 MB ceiling describes what is stored and what the plan is charged for, not what a clinic may choose in
    // the camera app. The case is a real phone photograph, both ways it is too big: 4000x3000 is well over the longest edge a
    // stored picture keeps, and noise at that size will not compress under the ceiling, so the arrival genuinely is several
    // megabytes and the test cannot pass on a small file wearing a label.
    const photograph = await sharp(randomBytes(4000 * 3000 * 3), { raw: { width: 4000, height: 3000, channels: 3 } })
      .jpeg({ quality: 90 })
      .toBuffer();
    expect(photograph.length).toBeGreaterThan(IMAGE_MAX_BYTES);
    const over = await upload(owner, { buffer: photograph, name: 'photo.jpg' });
    expect(over.status).toBe(200);
    const storedKey = over.body.data.logo as string;
    // What lands on disk is the bounded picture, not the arrival: inside the stored ceiling and inside the edge bound.
    expect(fs.statSync(stored(storedKey)).size).toBeLessThanOrEqual(IMAGE_MAX_BYTES);
    const storedMeta = await sharp(fs.readFileSync(stored(storedKey))).metadata();
    expect(Math.max(storedMeta.width ?? 0, storedMeta.height ?? 0)).toBeLessThanOrEqual(IMAGE_MAX_EDGE);

    // What is still refused is a file bigger than the upload itself allows, before anything decodes it.
    const before = await currentKey();
    const tooBig = await upload(owner, { buffer: jpeg(IMAGE_UPLOAD_MAX_BYTES + 1), name: 'huge.jpg' });
    expect(tooBig.status).toBe(422);
    expect(tooBig.body.message).toBe(msg('image.too_large'));
    expect(await currentKey()).toBe(before);
  });

  it('asks for the file', async () => {
    const res = await upload(owner);
    expect(res.status).toBe(400);
    expect((res.body.error as { field: string }[]).map((e) => e.field)).toEqual(['file']);
  });

  it('needs Organization Write to upload (Owner only by default, §20)', async () => {
    for (const token of [admin, doctor, receptionist, accountant]) {
      const res = await upload(token, { buffer: png(), name: 'logo.png' });
      expect(res.status).toBe(403);
    }
  });

  it("hides another organisation's logo", async () => {
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other clinic' } });
    expect((await logo(owner, other.id)).status).toBe(404);
    expect((await upload(owner, { buffer: png(), name: 'logo.png' }, other.id)).status).toBe(404);
  });

  it('no longer accepts a free-text logo on PUT /organizations/:id (422 organization.logo_upload_only)', async () => {
    const before = await currentKey();
    const res = await request(app)
      .put(`/api/v1/organizations/${ctx.organizationId}`)
      .set(bearer(owner))
      .send({ name: 'Renamed', logo: 'https://example.com/logo.png' });
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(msg('organization.logo_upload_only'));
    expect(res.body.error).toEqual([{ field: 'logo', message: msg('organization.logo_upload_only') }]);
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    expect(org.logo).toBe(before);
    expect(org.name).toBe('Test Clinic');
  });
});
