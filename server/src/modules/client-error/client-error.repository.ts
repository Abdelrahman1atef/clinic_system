import { logger } from '../../config/logger';

/**
 * 026 (constitution VI): this module never touches Prisma — a reported crash is not a database write (constitution
 * VII: it changes no data, so it is never audited either). The "repository" layer the architecture test requires
 * is this one function: the structured log line (through the logger's context + redaction, `config/logger.ts`)
 * that stands in for persistence (D7, FR-020).
 */
export const writeClientErrorLog = (fields: Record<string, unknown>): void => {
  logger.error('Client error reported', fields);
};
