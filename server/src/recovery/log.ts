/**
 * 079 (WP-06): the service's own log, one JSON line per event.
 *
 * A Windows service has no console, so the log is the only place a failure can be read from. WinSW captures stdout into a file of its own, and this
 * writes the same lines to `Logs\clinic-recovery.log` beside it, rotated at a size rather than a date - a clinic machine's disk is the one resource
 * nobody is watching, and a log that grows without a bound is how a full disk stops the backups.
 *
 * The lines are JSON because every other structured log in this installation is (`backup.sh` writes `{"event":"backup_failed",…}`), and because the
 * installer's `-CheckOnly` report and the PR evidence are both produced by reading them.
 */

import fs from 'fs';
import path from 'path';

export const LOG_ROTATE_BYTES = 5 * 1024 * 1024;
export const LOG_KEEP = 5;

export type Logger = (event: string, fields?: Record<string, unknown>) => void;

export const createLogger = (filePath: string, write: (line: string) => void = (line) => process.stdout.write(`${line}\n`)): Logger => {
  let checked = false;

  const rotate = (): void => {
    try {
      const size = fs.statSync(filePath).size;
      if (size < LOG_ROTATE_BYTES) return;
      // Oldest first, so `.4` becomes `.5` and nothing is overwritten before it has been shifted.
      for (let index = LOG_KEEP - 1; index >= 1; index -= 1) {
        const from = `${filePath}.${index}`;
        const to = `${filePath}.${index + 1}`;
        if (fs.existsSync(from)) fs.renameSync(from, to);
      }
      fs.renameSync(filePath, `${filePath}.1`);
    } catch {
      // A log that cannot be rotated is not a reason to stop backing up.
    }
  };

  return (event, fields = {}) => {
    const line = JSON.stringify({ ts: new Date().toISOString(), event, ...fields });
    write(line);
    try {
      if (!checked) {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        checked = true;
      }
      rotate();
      fs.appendFileSync(filePath, `${line}\n`, 'utf8');
    } catch {
      // The same: the log is evidence, the run is the job.
    }
  };
};
