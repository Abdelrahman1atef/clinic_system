import bcrypt from 'bcryptjs';
import request from 'supertest';
import type { Express } from 'express';
import { prisma } from '../setup/db';
import { seedOrgBranchAdmin, ADMIN_PASSWORD, loginAs, type SeededContext } from '../setup/auth';

// ---- minimal valid file buffers (research R18) -----------------------------------------------
//
// #518: `png()` and `jpeg()` used to be a signature followed by a few bytes - a file no decoder could read. That was
// enough while an upload was judged on its signature alone, and it stopped being enough when the resize began decoding
// every image: a phone photograph has to be decoded to be brought under the stored ceiling, so a file that is only a
// signature is now refused as `image.invalid_type`, which is the correct answer for it. These are real 8x8 images, encoded
// once and kept as base64, so a fixture is the same bytes on every run and any decoder can read it.
const PNG_8X8 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVR4nGPgEpH7jw8zjAwFAEFATsEMoZOnAAAAAElFTkSuQmCC',
  'base64'
);
const JPEG_8X8 = Buffer.from(
  '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAIAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAwT/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCbAFAH/9k=',
  'base64'
);

/** A complete image followed by zero bytes: every decoder ignores what comes after the image, so a file can be any size and still be a real one. */
const paddedTo = (image: Buffer, size: number): Buffer<ArrayBuffer> => {
  // `Buffer.alloc` is `Buffer<ArrayBuffer>`; `Buffer.from(image)` is `Buffer<ArrayBufferLike>`, which the upload helper's
  // `Buffer<ArrayBuffer>` parameter refuses (TS2345 at update.test.ts:40). Copying into an allocated buffer keeps one type.
  const out = Buffer.alloc(Math.max(size, image.length), 0);
  image.copy(out);
  return out;
};

export const jpeg = (size = JPEG_8X8.length) => paddedTo(JPEG_8X8, size);
export const png = (size = PNG_8X8.length) => paddedTo(PNG_8X8, size);
export const pdf = () => Buffer.from('%PDF-1.4\n1 0 obj\n<< >>\nendobj\n%%EOF');
export const tiff = () => Buffer.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0, 1, 2, 3, 4]);
export const dicom = () => Buffer.concat([Buffer.alloc(128), Buffer.from('DICM'), Buffer.from([1, 2, 3, 4, 5])]);
export const gif = () => Buffer.from('GIF89a', 'ascii');
export const exe = () => Buffer.from([0x4d, 0x5a, 0x90, 0x00, 3, 0, 0, 0]);
export const empty = () => Buffer.alloc(0);
export const big = (bytes: number) => Buffer.alloc(bytes, 1);

// ---- seeded context ----------------------------------------------------------------------------

export interface DocumentsContext extends SeededContext {
  ownerToken: string;
  activePatientId: string;
  inactivePatientId: string;
  deceasedPatientId: string;
  doctorToken: string;
  doctorUserId: string;
  assistantToken: string;
  assistantUserId: string;
  receptionistToken: string;
  accountantToken: string;
}

const createUser = async (
  app: Express,
  ctx: SeededContext,
  opts: { slug: keyof SeededContext['roles']; is_provider?: boolean; email: string }
) => {
  const user = await prisma.user.create({
    data: {
      organization_id: ctx.organizationId,
      branch_id: ctx.branchId,
      email: opts.email,
      password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: opts.slug,
      last_name: 'User',
      is_provider: opts.is_provider ?? false,
      user_roles: { create: [{ role_id: ctx.roles[opts.slug] }] },
    },
  });
  const token = await loginAs(app, opts.email);
  return { userId: user.id, token };
};

export const seedDocumentsContext = async (app: Express): Promise<DocumentsContext> => {
  const ctx = await seedOrgBranchAdmin();
  const ownerToken = await loginAs(app);

  const activePatient = await prisma.patient.create({
    data: { branch_id: ctx.branchId, patient_number: 'P-DOC-ACTIVE', first_name: 'Active', last_name: 'Patient', phone: '+966500001001' },
  });
  const inactivePatient = await prisma.patient.create({
    data: { branch_id: ctx.branchId, patient_number: 'P-DOC-INACTIVE', first_name: 'Inactive', last_name: 'Patient', phone: '+966500001002', status: 'inactive' },
  });
  const deceasedPatient = await prisma.patient.create({
    data: { branch_id: ctx.branchId, patient_number: 'P-DOC-DECEASED', first_name: 'Deceased', last_name: 'Patient', phone: '+966500001003', status: 'deceased' },
  });

  const doctor = await createUser(app, ctx, { slug: 'doctor', is_provider: true, email: 'doctor-doc@test.clinic' });
  const assistant = await createUser(app, ctx, { slug: 'assistant', is_provider: false, email: 'assistant-doc@test.clinic' });
  const receptionist = await createUser(app, ctx, { slug: 'receptionist', email: 'receptionist-doc@test.clinic' });
  const accountant = await createUser(app, ctx, { slug: 'accountant', email: 'accountant-doc@test.clinic' });

  return {
    ...ctx,
    ownerToken,
    activePatientId: activePatient.id,
    inactivePatientId: inactivePatient.id,
    deceasedPatientId: deceasedPatient.id,
    doctorToken: doctor.token,
    doctorUserId: doctor.userId,
    assistantToken: assistant.token,
    assistantUserId: assistant.userId,
    receptionistToken: receptionist.token,
    accountantToken: accountant.token,
  };
};

// ---- multipart request builder -----------------------------------------------------------------

export const uploadAs = (
  app: Express,
  token: string,
  fields: Record<string, string | number | boolean | (string | number)[] | undefined>,
  file?: { buffer: Buffer; name: string }
) => {
  let req = request(app).post('/api/v1/documents/upload').set('Authorization', `Bearer ${token}`);
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const v of value) req = req.field(key, String(v));
    } else {
      req = req.field(key, String(value));
    }
  }
  if (file) {
    req = req.attach('file', file.buffer, file.name);
  }
  return req;
};
