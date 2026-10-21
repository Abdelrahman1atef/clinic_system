/**
 * 034: tenant-host has no tables of its own — a clinic address is resolved before anyone signs in, through the host
 * directory (`platform-lifecycle.hosts.repository.ts`, the audited cross-organisation reads) and `shared/tenant-hosts.ts`.
 */
export {};
