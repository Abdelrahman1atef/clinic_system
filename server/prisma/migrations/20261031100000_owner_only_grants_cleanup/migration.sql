-- Audit SEC-02 / G8 (finish plan B1, 2026-10-31): organization:write and domains:write belong to the Owner role only, and audit_logs:read to
-- the system Owner and Admin roles — a custom (or Admin) role that was given them through the roles screen loses them. The application ignores
-- such grants already when permissions are resolved; this step removes the rows so the roles screen tells the truth.
-- ---- DATA STEP
DELETE FROM "role_permissions" rp
USING "roles" r, "permissions" p
WHERE rp."role_id" = r."id"
  AND rp."permission_id" = p."id"
  AND (
    (p."resource" || ':' || p."action" IN ('organization:write', 'domains:write') AND r."slug" <> 'owner')
    OR (p."resource" = 'audit_logs' AND p."action" = 'read' AND r."slug" NOT IN ('owner', 'admin'))
  );
