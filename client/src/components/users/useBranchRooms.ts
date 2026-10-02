import { useEffect, useState } from 'react';
import * as branchesApi from '../../api/branches';
import type { SelectOption } from '../ui';

/**
 * 021 US18 (MVP v1.16 §6 rule 13): the rooms a user's default room is chosen from — the active rooms of their branch,
 * plus the current one if it has since been closed (so the field still shows it). `null` branch = nothing to load.
 */
export function useBranchRooms(branchId: string | null | undefined, current?: { id: string; name: string } | null) {
  const [rooms, setRooms] = useState<branchesApi.Room[]>([]);

  useEffect(() => {
    if (!branchId) return;
    let cancelled = false;
    branchesApi
      .listRooms(branchId)
      .then((list) => {
        if (!cancelled) setRooms(list);
      })
      .catch(() => {
        if (!cancelled) setRooms([]);
      });
    return () => {
      cancelled = true;
    };
  }, [branchId]);

  const options: SelectOption[] = rooms.filter((room) => room.status === 'active').map((room) => ({ value: room.id, label: room.name }));
  if (current && !options.some((option) => option.value === current.id)) options.push({ value: current.id, label: current.name });
  return options;
}
