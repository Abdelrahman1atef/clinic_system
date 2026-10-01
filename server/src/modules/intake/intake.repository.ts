import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';

/** The only file touching Prisma for visit intakes (constitution VI). Rows are never deleted (020 research R1). */

const NAME_SELECT = { id: true, first_name: true, last_name: true } as const;

export const INTAKE_INCLUDE = {
  recorder: { select: NAME_SELECT },
  updater: { select: NAME_SELECT },
} satisfies Prisma.VisitIntakeInclude;

export type IntakeRow = Prisma.VisitIntakeGetPayload<{ include: typeof INTAKE_INCLUDE }>;
