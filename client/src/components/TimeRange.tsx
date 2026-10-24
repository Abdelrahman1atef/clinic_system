import { useFormatTime } from '../utils/time';

/**
 * Owner 2026-10-23: a time range whose two times are each isolated (<bdi>), so a 12-hour range with Arabic ص / م reads in
 * order in either page direction — inside a `dir="ltr"` span «8:00 ص–8:00 م» showed as «ص–8:00 م 8:00».
 */
export function TimeRange({ from, to }: { from: string; to: string }) {
  const fmt = useFormatTime();
  return (
    <>
      <bdi>{fmt(from)}</bdi>–<bdi>{fmt(to)}</bdi>
    </>
  );
}

export default TimeRange;
