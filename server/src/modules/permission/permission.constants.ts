export {
  PERMISSION_CATALOGUE, PERMISSION_MATRIX, PERMISSION_SCOPES, DEFAULT_ROLE_GRANTS, SYSTEM_ROLES, SYSTEM_ROLE_SLUGS,
  SCOPE_RANK, permissionKey, findCatalogueEntry, OWNER_ONLY_RESOURCES, isOwnerOnlyResource,
  OWNER_ONLY_PAIRS, SYSTEM_ROLE_ONLY_PAIRS, isOwnerOnlyGrant, isReservedGrant, roleMayHold,
} from '../../config/permissions';
export type { Grant, PermissionScope, SystemRoleSlug, CataloguePermission } from '../../config/permissions';
