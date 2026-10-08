import { logger } from '../../src/config/logger';
import {
  emitAppointmentEvent, registerAppointmentListener, resetAppointmentListeners, settleAppointmentEvents, type AppointmentEvent,
} from '../../src/shared/appointment-events';

const event = (over: Partial<AppointmentEvent> = {}): AppointmentEvent => ({
  kind: 'created',
  id: 'a1',
  organization_id: 'o1',
  branch_id: 'b1',
  patient_id: 'p1',
  provider_id: 'u1',
  date: '2026-10-09',
  start_time: '10:30',
  status: 'scheduled',
  actor_id: 'u2',
  ...over,
});

/** 023 research R6: the appointment events seam — listeners never fail the appointment request. */
describe('appointment events seam', () => {
  afterEach(() => {
    resetAppointmentListeners();
    jest.restoreAllMocks();
  });

  it('calls every listener with the event, in registration order', async () => {
    const calls: string[] = [];
    registerAppointmentListener((e) => void calls.push(`first:${e.kind}`));
    registerAppointmentListener(async (e) => {
      await Promise.resolve();
      calls.push(`second:${e.kind}:${e.previous?.id}`);
    });
    await emitAppointmentEvent(event({ kind: 'rescheduled', previous: { id: 'a0', date: '2026-10-08', start_time: '09:00', provider_id: 'u1' } }));
    expect(calls).toEqual(['first:rescheduled', 'second:rescheduled:a0']);
  });

  it('logs a failing listener (sync throw or rejection), still runs the others, and never rejects', async () => {
    const error = jest.spyOn(logger, 'error').mockImplementation(() => logger);
    const after = jest.fn();
    registerAppointmentListener(() => {
      throw new Error('boom');
    });
    registerAppointmentListener(async () => {
      throw new Error('async boom');
    });
    registerAppointmentListener(after);
    await expect(emitAppointmentEvent(event({ kind: 'cancelled' }))).resolves.toBeUndefined();
    expect(after).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledWith('Appointment event listener failed', expect.objectContaining({ kind: 'cancelled', appointment_id: 'a1', error: 'boom' }));
  });

  it('registers a function once and can remove it', async () => {
    const listener = jest.fn();
    const off = registerAppointmentListener(listener);
    registerAppointmentListener(listener);
    await emitAppointmentEvent(event());
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    await emitAppointmentEvent(event());
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does nothing without listeners, and resetAppointmentListeners forgets them all', async () => {
    await expect(emitAppointmentEvent(event())).resolves.toBeUndefined();
    const listener = jest.fn();
    registerAppointmentListener(listener);
    resetAppointmentListeners();
    await emitAppointmentEvent(event());
    expect(listener).not.toHaveBeenCalled();
  });

  it('settles every emission a request did not wait for, including those its listeners started (023 T035)', async () => {
    const done: string[] = [];
    const slow = (ms: number, label: string) =>
      new Promise<void>((resolve) => {
        setTimeout(() => {
          done.push(label);
          resolve();
        }, ms);
      });
    registerAppointmentListener(async (e) => {
      await slow(20, e.kind);
      if (e.kind === 'created') void emitAppointmentEvent(event({ kind: 'updated' }));
    });
    void emitAppointmentEvent(event());
    void emitAppointmentEvent(event({ kind: 'cancelled' }));
    expect(done).toEqual([]);
    await settleAppointmentEvents();
    expect(done.sort()).toEqual(['cancelled', 'created', 'updated']);
    await expect(settleAppointmentEvents()).resolves.toBeUndefined();
  });
});
