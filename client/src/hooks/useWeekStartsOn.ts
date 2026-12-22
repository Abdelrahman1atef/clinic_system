import { useEffect, useState } from 'react';
import * as organizationsApi from '../api/organizations';
import { useAuth } from '../context/AuthContext';
import { DEFAULT_WEEK_STARTS_ON } from '../utils/date';

/**
 * Owner decision 2026-12-22: the clinic's first day of the week (0 Sunday … 6 Saturday) as its settings hold it — the
 * calendar's week view comes from the server, and this is what the client needs for its own week ranges (*This week*).
 * Saturday until the settings answer, which is also the server's default, so the first paint never shows a Sunday week.
 */
export const useWeekStartsOn = (): number => {
  const { user } = useAuth();
  const [weekStartsOn, setWeekStartsOn] = useState<number>(DEFAULT_WEEK_STARTS_ON);
  const organizationId = user?.organization_id;
  useEffect(() => {
    if (!organizationId) return;
    let active = true;
    organizationsApi
      .get(organizationId)
      .then((org) => {
        if (active) setWeekStartsOn(org.week_starts_on ?? DEFAULT_WEEK_STARTS_ON);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [organizationId]);
  return weekStartsOn;
};
