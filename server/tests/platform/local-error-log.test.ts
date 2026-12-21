import fs from 'fs';
import os from 'os';
import path from 'path';
import { LOCAL_ERROR_LOG, localErrorLine, recordLocalError } from '../../src/shared/local-error-log';

/**
 * 079 (#358): the file a clinic's Owner can send.
 *
 * He hit a 500 on his own machine and had to find a needle in a JSON log. On a local installation there is nobody to ask, so the installation keeps one
 * line per server error and the screen that shows the reference says where the file is. The rules that matter: one line, the same shape every time, the
 * same reference the person sees, and nothing that could carry a patient's data or a secret.
 */
const facts = {
  at: new Date('2026-12-21T18:00:00.000Z'),
  reference: 'WDEZCSNF',
  route: '/api/v1/auth/login',
  errorClass: 'TypeError',
  message: 'cannot read properties of undefined (reading "id")',
};

const tempFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-errors-')), 'clinic-errors.log');

describe('the line a clinic sends', () => {
  it('is one line, in a fixed order, with the reference the person was shown', () => {
    expect(localErrorLine(facts)).toBe(
      '2026-12-21T18:00:00.000Z | WDEZCSNF | /api/v1/auth/login | TypeError | cannot read properties of undefined (reading "id")\n',
    );
  });

  it('keeps a multi-line message on one line, and a missing reference as a dash', () => {
    const line = localErrorLine({ ...facts, reference: undefined, message: 'first line\nsecond line\r\nthird' });
    expect(line).toBe('2026-12-21T18:00:00.000Z | - | /api/v1/auth/login | TypeError | first line second line third\n');
    expect(line.split('\n').filter(Boolean)).toHaveLength(1);
  });

  it('is written on a clinic\'s own machine, and nowhere else', () => {
    const file = tempFile();
    expect(recordLocalError(facts, { profile: 'local', file })).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toContain('WDEZCSNF');

    const hostedFile = tempFile();
    expect(recordLocalError(facts, { profile: 'hosted', file: hostedFile })).toBe(false);
    expect(fs.existsSync(hostedFile)).toBe(false);
  });

  it('appends, rather than replacing the last fault with this one', () => {
    const file = tempFile();
    recordLocalError(facts, { profile: 'local', file });
    recordLocalError({ ...facts, reference: 'SECOND01' }, { profile: 'local', file });
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('SECOND01');
  });

  it('never throws when the file cannot be written', () => {
    // A directory that cannot exist under a file: the failure a clinic would see is a permission on its own disk, and it must not change the answer the
    // person is reading. The file is created first, because `mkdirSync` with `recursive` creates every missing directory on the way - a path under a
    // file that does not exist yet is a path it happily makes, and the first version of this test passed a path like that and called it a failure.
    const blocking = tempFile();
    fs.writeFileSync(blocking, '');
    const blocked = path.join(blocking, 'nested', 'clinic-errors.log');
    expect(recordLocalError(facts, { profile: 'local', file: blocked })).toBe(false);
    // And the same answer when the folder itself is missing and cannot be made for another reason: a path with a file where a directory has to be.
    expect(fs.existsSync(blocked)).toBe(false);
  });

  it('is the file the setup names, in the folder the installation keeps its logs in', () => {
    expect(LOCAL_ERROR_LOG).toBe('C:\\ProgramData\\Kelancare\\Logs\\clinic-errors.log');
  });

  it('is written by the handler that answers a 500', () => {
    const middleware = fs.readFileSync(path.resolve(__dirname, '../../src/middleware/error.middleware.ts'), 'utf8');
    expect(middleware).toMatch(/status: 500[\s\S]{0,800}?recordLocalError\(/);
    // And it carries no body: the facts are the route, the class and the message, never the request.
    expect(middleware).not.toMatch(/recordLocalError\(\{[\s\S]{0,400}?req\.body/);
  });
});
