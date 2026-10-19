import { describe, expect, it } from 'vitest';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { solveChallenge, type PowChallenge } from '../src/pow';

/** 031 (G15): the browser half of the bot check, against a puzzle made the way the server makes it. */
const make = (secret: number, max = 300): PowChallenge => {
  const salt = 'a1b2c3d4e5f6';
  const challenge = createHash('sha256').update(`${salt}${secret}`).digest('hex');
  const base = { id: randomUUID(), salt, challenge, max_number: max, expires_at: Date.now() + 60_000 };
  return { ...base, algorithm: 'SHA-256', signature: createHmac('sha256', 'k').update(JSON.stringify(base)).digest('hex') };
};

describe('solveChallenge', () => {
  it('finds the secret number and returns the puzzle with it', async () => {
    const puzzle = make(187);
    const solution = await solveChallenge(puzzle, { batch: 50 });
    expect(solution).toMatchObject({ number: 187, id: puzzle.id, signature: puzzle.signature });
    expect(solution).not.toHaveProperty('algorithm');
  });

  it('returns null when nothing up to max_number fits', async () => {
    expect(await solveChallenge(make(500, 100))).toBeNull();
  });

  it('stops when aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await solveChallenge(make(10), { signal: controller.signal })).toBeNull();
  });
});
