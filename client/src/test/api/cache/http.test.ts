import axios from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api, { ApiError, clearSession, currentCacheScope, setActiveBranchHeader, setTokenGetter } from '../../../api/client';
import { cachedAdapter, type AdapterResponse, type CacheableRequest } from '../../../api/cache/http';
import { cacheStats } from '../../../api/cache/store';

type Config = CacheableRequest & Record<string, unknown>;

let identity = 'org1:u1:';
let variant = 'b1|en';
let served: Record<string, unknown> = {};
const network = vi.fn(async (config: Config): Promise<AdapterResponse> => {
  const key = `${config.method?.toUpperCase()} ${config.url}`;
  if (key in served && served[key] instanceof Error) throw served[key];
  return { data: JSON.stringify({ status: 'success', data: served[key] ?? null }), status: 200, statusText: 'OK', headers: {}, config };
});

const jwt = (claims: Record<string, unknown>) => `h.${btoa(JSON.stringify(claims)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.s`;

beforeEach(() => {
  identity = 'org1:u1:';
  variant = 'b1|en';
  served = { 'GET /services': { items: [{ id: 's1', name: 'Cleaning' }] }, 'GET /patients': { items: [{ id: 'p1' }] } };
  network.mockClear();
  api.defaults.adapter = cachedAdapter(network, { identity: () => identity, variant: () => variant }) as never;
});

afterEach(() => {
  api.defaults.adapter = axios.defaults.adapter;
});

describe('069 the API client keeps listed reads', () => {
  it('answers a catalogue read from memory, each caller with its own copy', async () => {
    const first = (await api.get<{ items: Array<{ name: string }> }>('/services')).data;
    first.items[0].name = 'changed by one screen';
    const second = (await api.get<{ items: Array<{ name: string }> }>('/services')).data;
    expect(second.items[0].name).toBe('Cleaning');
    expect(network).toHaveBeenCalledTimes(1);
  });

  it('sends every unlisted read to the network, as before', async () => {
    await api.get('/patients');
    await api.get('/patients');
    expect(network).toHaveBeenCalledTimes(2);
  });

  // #249: a read the client cancelled is not a reason to serve a kept answer - the caller abandoned the request, so it gets the cancellation
  // and the screen is never told it is reading saved data. Defence for a path no caller reaches today: the reads that carry an AbortSignal are
  // not cached routes, and this is what keeps the line true the day one of them is.
  it('does not answer a cancelled read with the kept answer (#249)', async () => {
    await api.get('/services', { cache: 'live' });
    const cancelled: any = new Error('canceled');
    cancelled.name = 'CanceledError';
    cancelled.code = 'ERR_CANCELED';
    cancelled.__CANCEL__ = true;
    cancelled.isAxiosError = true;
    network.mockImplementationOnce(async (config) => {
      cancelled.config = config;
      throw cancelled;
    });
    await expect(api.get('/services', { cache: 'live' })).rejects.toBeInstanceOf(ApiError);
  });

  it('a saved change to the resource makes the next read ask again', async () => {
    await api.get('/services');
    await api.post('/services', { name: 'Whitening' });
    served['GET /services'] = { items: [{ id: 's1' }, { id: 's2' }] };
    const after = (await api.get<{ items: unknown[] }>('/services')).data;
    expect(after.items).toHaveLength(2);
    expect(network.mock.calls.filter(([c]) => c.method === 'get')).toHaveLength(2);
  });

  // #1146: a room, an hour or a holiday is read as part of its branch's list and changed at the top level (`PUT /rooms/:id`),
  // so the saved change has to make that list stale — otherwise the screen goes on showing what it held before the save, and
  // the next edit is filled in from those old values.
  it('a saved edit to one room, hour or holiday is seen at once (#1146)', async () => {
    served['GET /branches/b1/rooms'] = [{ id: 'r1', name: 'room 1' }];
    served['GET /branches/b1/working-hours'] = [{ id: 'w1', start_time: '09:00' }];
    served['GET /branches/b1/holidays'] = [{ id: 'h1', name: 'Eid' }];
    const reads = (url: string) => network.mock.calls.filter(([c]) => c.method === 'get' && c.url === url).length;

    await api.get('/branches/b1/rooms');
    await api.get('/branches/b1/working-hours');
    await api.get('/branches/b1/holidays');

    await api.put('/rooms/r1', { name: 'Room A' });
    await api.put('/working-hours/w1', { start_time: '10:00' });
    await api.delete('/holidays/h1');

    served['GET /branches/b1/rooms'] = [{ id: 'r1', name: 'Room A' }];
    served['GET /branches/b1/working-hours'] = [{ id: 'w1', start_time: '10:00' }];
    served['GET /branches/b1/holidays'] = [];

    expect((await api.get<Array<{ name: string }>>('/branches/b1/rooms')).data[0].name).toBe('Room A');
    expect((await api.get<Array<{ start_time: string }>>('/branches/b1/working-hours')).data[0].start_time).toBe('10:00');
    expect((await api.get<Array<unknown>>('/branches/b1/holidays')).data).toHaveLength(0);
    expect(reads('/branches/b1/rooms')).toBe(2);
    expect(reads('/branches/b1/working-hours')).toBe(2);
    expect(reads('/branches/b1/holidays')).toBe(2);
  });

  it('a background save keeps the lists built from its resource; a real change to it does not', async () => {
    const gets = () => network.mock.calls.filter(([c]) => c.method === 'get').length;
    await api.get('/providers');
    await api.put('/users/me/preferences', { theme: 'dark' });
    await api.get('/providers');
    expect(gets()).toBe(1);
    await api.put('/users/u2', { first_name: 'Dina' });
    await api.get('/providers');
    expect(gets()).toBe(2);
  });

  it('a refused write changes nothing', async () => {
    await api.get('/services');
    served['POST /services'] = Object.assign(new Error('refused'), { isAxiosError: true, response: { status: 422, data: {}, headers: {} } });
    await expect(api.post('/services', {})).rejects.toBeTruthy();
    await api.get('/services');
    expect(network.mock.calls.filter(([c]) => c.method === 'get')).toHaveLength(1);
  });

  it('never shares an answer between clinics, people, branches or languages', async () => {
    await api.get('/services');
    variant = 'b2|en';
    await api.get('/services');
    variant = 'b1|ar';
    await api.get('/services');
    identity = 'org2:u1:';
    await api.get('/services');
    expect(network).toHaveBeenCalledTimes(4);
  });

  it('honours a per-request choice: `false`, a preset, and a fresh recompute', async () => {
    await api.get('/services', { cache: false });
    await api.get('/services', { cache: false });
    expect(network).toHaveBeenCalledTimes(2);
    await api.get('/patients', { cache: 'list' });
    await api.get('/patients', { cache: 'list' });
    expect(network).toHaveBeenCalledTimes(3);
    await api.get('/services', { params: { fresh: true } });
    expect(network).toHaveBeenCalledTimes(4);
  });

  it('never keeps files', async () => {
    await api.get('/services', { responseType: 'blob' });
    await api.get('/services', { responseType: 'blob' });
    expect(network).toHaveBeenCalledTimes(2);
  });
});

describe('069 scope and session', () => {
  afterEach(() => {
    setTokenGetter();
    setActiveBranchHeader(null);
  });

  it('keys by the clinic, person and support session in the token, the branch and the language', () => {
    setTokenGetter(() => jwt({ organization_id: 'o1', id: 'u1' }));
    expect(currentCacheScope()).toBe('o1:u1:||en');
    setActiveBranchHeader('b2');
    expect(currentCacheScope()).toBe('o1:u1:|b2|en');
    setTokenGetter(() => jwt({ organization_id: 'o2', id: 'u1', sid: 'sup1' }));
    expect(currentCacheScope()).toBe('o2:u1:sup1|b2|en');
  });

  it('forgets every kept answer when the session ends', async () => {
    await api.get('/services');
    expect(cacheStats().entries).toBe(1);
    clearSession({ broadcast: false });
    expect(cacheStats().entries).toBe(0);
  });
});
