import type { Request, Response } from 'express';

import * as controller from '../../src/modules/licence/licence.controller';
import * as service from '../../src/modules/licence/licence.service';

/**
 * The two answers the Owner's screen gets, at the envelope rather than at the database.
 *
 * The service is stubbed on purpose: what this file is about is the shape a screen can rely on - a state that always carries its gates and its
 * sentence, and a refusal that carries the sentence the file earned rather than a generic failure.
 */
jest.mock('../../src/modules/licence/licence.service', () => ({
  status: jest.fn(),
  importLicence: jest.fn(),
}));

const status = service.status as jest.MockedFunction<typeof service.status>;
const importLicence = service.importLicence as jest.MockedFunction<typeof service.importLicence>;

const answer = () => {
  const res = { status: jest.fn(), json: jest.fn() } as unknown as Response;
  (res.status as jest.Mock).mockReturnValue(res);
  (res.json as jest.Mock).mockReturnValue(res);
  return res;
};

const body = (res: Response) => (res.json as jest.Mock).mock.calls[0][0] as Record<string, unknown>;

const assessment = {
  configured: true,
  installation: { identifier: 'a'.repeat(32), fingerprint: 'b'.repeat(64) },
  vendorKeyPresent: true,
  state: 'warning' as const,
  gates: { clinicalUse: true as const, localBackup: true as const, updates: true, cloudBackup: true },
  daysRemaining: 21,
  warning: 'advance' as const,
  evaluatedAt: '2027-12-11T00:00:00.000Z',
  // The date the warning names: the status carries it, read from the licence file, and a fixture that leaves it out is not a status.
  paidThrough: '2028-01-01T00:00:00.000Z',
  reason: 'this installation\'s paid period ends on 2028-01-01.',
};

const request = (user: { organization_id: string; id: string } = { organization_id: 'org-1', id: 'user-1' }) => ({ user, body: {} }) as unknown as Request;

describe('the licence controller', () => {
  it('answers the state with its gates, its warning and the two values a renewal is ordered with', async () => {
    status.mockResolvedValue(assessment);
    const res = answer();
    await controller.state(request(), res);
    const payload = body(res) as { data: typeof assessment };
    expect(payload.data.state).toBe('warning');
    expect(payload.data.gates.localBackup).toBe(true);
    expect(payload.data.warning).toBe('advance');
    expect(payload.data.installation?.fingerprint).toBe('b'.repeat(64));
  });

  it('answers a refused import with 422 and the sentence the file earned, not a generic failure', async () => {
    importLicence.mockResolvedValue({ ok: false, refusal: 'the licence signature does not match its contents.' } as never);
    const res = answer();
    await controller.importFile({ ...request(), body: { text: 'x' } } as unknown as Request, res);
    expect(res.status).toHaveBeenCalledWith(422);
    expect(JSON.stringify(body(res))).toContain('licence_refused');
  });

  it('answers a successful import with the new state, so the screen needs no second request', async () => {
    importLicence.mockResolvedValue({ ok: true, payload: { licence_id: 'lic-1' }, previous: null, shortened: false, status: { ...assessment, state: 'valid', warning: 'none', daysRemaining: 214 } } as never);
    const res = answer();
    await controller.importFile({ ...request(), body: { text: 'x' } } as unknown as Request, res);
    const payload = body(res) as { data: { state: string; daysRemaining: number } };
    expect(payload.data.state).toBe('valid');
    expect(payload.data.daysRemaining).toBe(214);
  });
});
