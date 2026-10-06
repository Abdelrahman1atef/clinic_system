/** A user as the hub summary shows them (021): the display name in English and, when both parts exist, in Arabic. */
export interface PersonRef {
  id: string;
  name: string;
  name_ar: string | null;
}

export const personRef = (u: { id: string; first_name: string; last_name: string; first_name_ar?: string | null; last_name_ar?: string | null }): PersonRef => ({
  id: u.id,
  name: `${u.first_name} ${u.last_name}`,
  name_ar: u.first_name_ar && u.last_name_ar ? `${u.first_name_ar} ${u.last_name_ar}` : null,
});

/** The Prisma `select` that `personRef` needs. */
export const PERSON_SELECT = { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } as const;
