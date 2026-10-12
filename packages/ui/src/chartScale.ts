/** 025 research R15: the value axis of `BarChart`. */

const NICE_STEPS = [1, 2, 2.5, 5, 10];

/** The axis maximum: the largest value rounded up to 1, 2, 2.5 or 5 × a power of ten (1 for nothing to draw). */
export const niceMax = (value: number): number => {
  if (!(value > 0)) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = NICE_STEPS.find((s) => s * magnitude >= value) ?? 10;
  return Number((step * magnitude).toPrecision(12));
};
