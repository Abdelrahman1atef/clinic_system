import { body } from 'express-validator';
import { msg } from '../../shared/validation';
import { PERMISSION_SCOPES, findCatalogueEntry } from './permission.constants';

export interface GrantInput {
  resource?: unknown;
  action?: unknown;
  scope?: unknown;
}

/** A grant is valid when its pair exists in the catalogue and its scope is `all` or an allowed qualifier. */
export const isValidGrant = (g: GrantInput): boolean => {
  if (!g || typeof g.resource !== 'string' || typeof g.action !== 'string') return false;
  const entry = findCatalogueEntry(g.resource, g.action);
  if (!entry) return false;
  if (g.scope === undefined || g.scope === null || g.scope === 'all') return true;
  if (typeof g.scope !== 'string' || !(PERMISSION_SCOPES as readonly string[]).includes(g.scope)) return false;
  return (entry.qualifiers as readonly string[]).includes(g.scope);
};

/** `permissions: [{ resource, action, scope? }]` (used by PUT /roles/:id/permissions). */
export const validateGrantList = (field = 'permissions') => [
  body(field)
    .isArray()
    .withMessage(msg('validation.invalid_value', field))
    .bail()
    .custom((list: GrantInput[]) => list.every((g) => isValidGrant(g)))
    .withMessage(msg('validation.invalid_value', field)),
];
