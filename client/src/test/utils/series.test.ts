import { describe, expect, it } from 'vitest';
import { nextInSeries, slugify } from '../../utils/series';

describe('nextInSeries (014 R15)', () => {
  it('increments the last number and keeps its padding', () => {
    expect(nextInSeries('Chair 1')).toBe('Chair 2');
    expect(nextInSeries('Chair 9')).toBe('Chair 10');
    expect(nextInSeries('R-09')).toBe('R-10');
    expect(nextInSeries('007')).toBe('008');
    expect(nextInSeries('Room 2B')).toBe('Room 3B');
    expect(nextInSeries('غرفة 3')).toBe('غرفة 4');
  });

  it('starts empty when there is no number', () => {
    expect(nextInSeries('A')).toBe('');
    expect(nextInSeries('')).toBe('');
  });
});

describe('slugify (014 R11)', () => {
  it('follows the server slug rule', () => {
    expect(slugify('Lab Tech')).toBe('lab_tech');
    expect(slugify('Café 2')).toBe('cafe_2');
    expect(slugify('  X-ray / Imaging  ')).toBe('x_ray_imaging');
    expect(slugify('فني مختبر')).toBe('');
  });
});
