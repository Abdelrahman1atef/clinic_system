import winston from 'winston';
import { env, isProduction, isTest } from './env';

/**
 * Structured application logger (spec §2 "Winston"). JSON lines in production for log shippers,
 * readable output in development, silent under test so suites stay quiet.
 */
export const logger = winston.createLogger({
  level: env.LOG_LEVEL,
  silent: isTest && env.LOG_LEVEL !== 'debug',
  format: isProduction
    ? winston.format.combine(winston.format.timestamp(), winston.format.errors({ stack: true }), winston.format.json())
    : winston.format.combine(
        winston.format.colorize(),
        winston.format.timestamp({ format: 'HH:mm:ss' }),
        winston.format.errors({ stack: true }),
        winston.format.printf(({ level, message, timestamp, stack, ...meta }) => {
          const rest = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
          return `${timestamp} ${level}: ${stack ?? message}${rest}`;
        })
      ),
  transports: [new winston.transports.Console()],
});

export default logger;
