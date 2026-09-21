import dotenv from 'dotenv';

dotenv.config();

const required = (name: string): string => {
  const value = process.env[name];
  if (!value || value.trim() === '') {
    throw new Error(`${name} is required`);
  }
  return value;
};

const optional = (name: string, fallback: string): string => {
  const value = process.env[name];
  return value && value.trim() !== '' ? value : fallback;
};

const nodeEnv = optional('NODE_ENV', 'development');

/**
 * Validated environment. Importing this module fails fast when a mandatory
 * variable is missing so the server never starts with an insecure default.
 */
export const env = {
  NODE_ENV: nodeEnv,
  PORT: parseInt(optional('PORT', '5000'), 10),
  DATABASE_URL: required('DATABASE_URL'),
  JWT_SECRET: required('JWT_SECRET'),
  JWT_EXPIRES_IN: optional('JWT_EXPIRES_IN', '15m'),
  REDIS_HOST: optional('REDIS_HOST', 'localhost'),
  REDIS_PORT: parseInt(optional('REDIS_PORT', '6379'), 10),
  REDIS_PASSWORD: process.env.REDIS_PASSWORD || undefined,
  LOG_LEVEL: optional('LOG_LEVEL', 'info'),
  /** Parallel jobs the in-process audit worker handles (spec §17: non-blocking queued writes). */
  AUDIT_QUEUE_CONCURRENCY: parseInt(optional('AUDIT_QUEUE_CONCURRENCY', '5'), 10),
} as const;

export const isDevelopment = env.NODE_ENV === 'development';
export const isTest = env.NODE_ENV === 'test';
export const isProduction = env.NODE_ENV === 'production';
