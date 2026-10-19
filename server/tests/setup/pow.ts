import crypto from 'crypto';
import request from 'supertest';
import type { Express } from 'express';
import type { Challenge, Solution } from '../../src/shared/pow';

/** 031 (G15): what a browser does — find the secret number of a public challenge (tests keep POW_MAX_NUMBER tiny). */
export const solve = (c: Challenge): Solution => {
  for (let n = 0; n <= c.max_number; n += 1) {
    if (crypto.createHash('sha256').update(`${c.salt}${n}`).digest('hex') === c.challenge) {
      const { algorithm: _algorithm, ...rest } = c;
      return { ...rest, number: n };
    }
  }
  throw new Error('unsolvable challenge');
};

/** A fresh solved puzzle from the API, ready to send as `pow`. */
export const freshPow = async (app: Express): Promise<Solution> => solve((await request(app).get('/api/public/challenge')).body.data as Challenge);
