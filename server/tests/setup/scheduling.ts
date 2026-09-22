import bcrypt from 'bcryptjs';
import type { Express } from 'express';
import { prisma } from './db';
import { ADMIN_PASSWORD, loginAs, SeededContext } from './auth';

/** "YYYY-MM-DD" of the next occurrence of `weekday` (0 = Sunday) at least `minDaysAhead` days from today (UTC). */
export const nextDate = (weekday: number, minDaysAhead = 2): string => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + minDaysAhead);
  while (d.getUTCDay() !== weekday) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

export const pastDate = (): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 3);
  return d.toISOString().slice(0, 10);
};

/**
 * Branch hours Sun–Thu 09:00–17:00 (break 13:00–14:00), Sat 10:00–14:00, Friday closed;
 * two rooms (capacity 1 and 2) and one patient.
 */
export const seedBranchCalendar = async (ctx: SeededContext) => {
  for (const day of [0, 1, 2, 3, 4]) {
    await prisma.workingHours.create({ data: { branch_id: ctx.branchId, day_of_week: day, start_time: '09:00', end_time: '17:00', break_start: '13:00', break_end: '14:00' } });
  }
  await prisma.workingHours.create({ data: { branch_id: ctx.branchId, day_of_week: 6, start_time: '10:00', end_time: '14:00' } });
  const room1 = await prisma.room.create({ data: { branch_id: ctx.branchId, name: 'Chair 1', code: 'C1', capacity: 1 } });
  const room2 = await prisma.room.create({ data: { branch_id: ctx.branchId, name: 'Surgery', code: 'S1', capacity: 2 } });
  const patient = await prisma.patient.create({
    data: { branch_id: ctx.branchId, patient_number: 'P-SCHED-1', first_name: 'Sara', last_name: 'Ali', phone: '+966500001000' },
  });
  return { room1, room2, patient };
};

/** An active provider (doctor role) with a Sun–Thu 09:00–12:00 schedule of 30-minute slots, plus their token. */
export const seedProvider = async (app: Express, ctx: SeededContext, options: { schedule?: boolean; slot?: number; email?: string } = {}) => {
  const email = options.email ?? `dr-${Math.random().toString(36).slice(2, 8)}@test.clinic`;
  const user = await prisma.user.create({
    data: {
      organization_id: ctx.organizationId,
      branch_id: ctx.branchId,
      email,
      password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: 'Dina',
      last_name: 'Doctor',
      is_provider: true,
      specialty: 'Dentistry',
      user_roles: { create: [{ role_id: ctx.roles.doctor }] },
    },
  });
  if (options.schedule !== false) {
    for (const day of [0, 1, 2, 3, 4]) {
      await prisma.providerSchedule.create({
        data: { user_id: user.id, branch_id: ctx.branchId, day_of_week: day, start_time: '09:00', end_time: '12:00', slot_duration: options.slot ?? 30 },
      });
    }
  }
  const token = await loginAs(app, email);
  return { id: user.id, email, token };
};
