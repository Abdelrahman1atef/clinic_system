import fs from 'fs';
import path from 'path';
import { env } from '../config/env';
import { logger } from '../config/logger';

/**
 * 079 (#358): the file a clinic's Owner can send when the installation answers a server error.
 *
 * He hit a 500 on his own machine and had to open a full JSON log and find a needle in it. A clinic owner never will, and on a local installation there is
 * no support channel to ask - so the installation keeps one line per server error, in a file the setup's README names, and the screen that shows the
 * reference says where it is.
 *
 * What goes in: the time, the reference the person sees, the route, the error's class and its first message line. What does not: request bodies, query
 * values, headers, tokens or any patient data - this file is meant to be sent to someone.
 */
export const LOCAL_ERROR_LOG = 'C:\\ProgramData\\Kelancare\\Logs\\clinic-errors.log';

export interface LocalErrorFacts {
  at: Date;
  reference?: string;
  route: string;
  errorClass: string;
  message: string;
}

/** One line, the same shape every time: `time | reference | route | class | message`. */
export const localErrorLine = (facts: LocalErrorFacts): string =>
  [facts.at.toISOString(), facts.reference ?? '-', facts.route, facts.errorClass, facts.message.replace(/[\r\n]+/g, ' ').trim()].join(' | ') + '\n';

/**
 * Appends the line, on a local installation only. Never throws: a log file that cannot be written must not change the answer the person is reading - the
 * same rule the error counter follows one file over.
 */
export const recordLocalError = (
  facts: LocalErrorFacts,
  options: { profile?: string; file?: string } = {},
): boolean => {
  const profile = options.profile ?? env.DEPLOYMENT_PROFILE;
  if (profile !== 'local') return false;
  const file = options.file ?? LOCAL_ERROR_LOG;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, localErrorLine(facts), 'utf8');
    return true;
  } catch (err) {
    logger.warn('could not append to the clinic error log', { error: (err as Error).message });
    return false;
  }
};
