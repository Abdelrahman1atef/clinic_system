import api from './client';

export interface Branch {
  id: string;
  organization_id: string;
  name: string;
  name_ar: string | null;
  code: string;
  address: string | null;
  /** #1196: the branch's own printed identity; null prints the organisation's value instead (absent before v1.74). */
  address_ar?: string | null;
  license_number?: string | null;
  tax_id?: string | null;
  payment_instructions?: string | null;
  payment_instructions_ar?: string | null;
  city: string | null;
  country: string;
  phone: string | null;
  email: string | null;
  is_main: boolean;
  status: 'active' | 'inactive';
  /** 041 (MVP v1.40 §8 rule 26): how *Call patient* reaches the waiting room (absent before v1.40 = table). */
  call_mode?: 'table' | 'sound' | 'display';
}

export interface BranchInput {
  name: string;
  name_ar?: string;
  code: string;
  /** #1196: `null` clears the field and prints the organisation's; `undefined` would leave it untouched. */
  address?: string | null;
  address_ar?: string | null;
  license_number?: string | null;
  tax_id?: string | null;
  payment_instructions?: string | null;
  payment_instructions_ar?: string | null;
  city?: string | null;
  phone?: string | null;
  email?: string;
  is_main?: boolean;
}

export const list = async (): Promise<Branch[]> => (await api.get<Branch[]>('/branches')).data;
export const create = async (input: BranchInput): Promise<Branch> => (await api.post<Branch>('/branches', input)).data;
export const update = async (id: string, input: Partial<BranchInput> & { status?: Branch['status']; call_mode?: Branch['call_mode'] }): Promise<Branch> =>
  (await api.put<Branch>(`/branches/${id}`, input)).data;
export const remove = async (id: string): Promise<Branch> => (await api.delete<Branch>(`/branches/${id}`)).data;

/** 044 (MVP v1.42 §8 rule 26): a waiting-hall screen of the branch (its key is shown once, at creation). */
export interface HallScreen {
  id: string;
  name: string;
  created_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
}

export interface NewHallScreen extends HallScreen {
  key: string;
  /** The link to open on the TV — `…/waiting-display#key=…`. */
  url: string;
}

export const listDisplays = async (branchId: string): Promise<HallScreen[]> => (await api.get<HallScreen[]>(`/branches/${branchId}/displays`)).data;
export const addDisplay = async (branchId: string, name: string): Promise<NewHallScreen> =>
  (await api.post<NewHallScreen>(`/branches/${branchId}/displays`, { name })).data;
export const removeDisplay = async (branchId: string, displayId: string): Promise<void> => {
  await api.delete(`/branches/${branchId}/displays/${displayId}`);
};

// ---- rooms (spec §5) --------------------------------------------------------------------------

export type RoomType = 'exam' | 'procedure' | 'general';
export type RoomStatus = 'active' | 'inactive' | 'maintenance';

export interface Room {
  id: string;
  branch_id: string;
  name: string;
  code: string | null;
  type: RoomType;
  capacity: number;
  status: RoomStatus;
  notes: string | null;
}

export interface RoomInput {
  name: string;
  code?: string;
  type?: RoomType;
  capacity?: number;
  status?: RoomStatus;
  notes?: string;
}

/** 013 B006-5: the branch's name in the active language (Arabic when there is one). */
export const branchName = (b: Pick<Branch, 'name' | 'name_ar'>, lng: string) => (lng === 'ar' && b.name_ar ? b.name_ar : b.name);

export const listRooms = async (branchId: string, includeInactive = false): Promise<Room[]> =>
  (await api.get<Room[]>(`/branches/${branchId}/rooms`, { params: includeInactive ? { include_inactive: true } : {} })).data;
export const createRoom = async (branchId: string, input: RoomInput): Promise<Room> => (await api.post<Room>(`/branches/${branchId}/rooms`, input)).data;
export const updateRoom = async (id: string, input: Partial<RoomInput>): Promise<Room> => (await api.put<Room>(`/rooms/${id}`, input)).data;
export const removeRoom = async (id: string): Promise<Room> => (await api.delete<Room>(`/rooms/${id}`)).data;

// ---- working hours ----------------------------------------------------------------------------

export interface WorkingHours {
  id: string;
  branch_id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  is_open: boolean;
  break_start: string | null;
  break_end: string | null;
}

export interface WorkingHoursInput {
  day_of_week: number;
  start_time: string;
  end_time: string;
  break_start?: string;
  break_end?: string;
}

export const listWorkingHours = async (branchId: string): Promise<WorkingHours[]> => (await api.get<WorkingHours[]>(`/branches/${branchId}/working-hours`)).data;
export const createWorkingHours = async (branchId: string, input: WorkingHoursInput): Promise<WorkingHours> =>
  (await api.post<WorkingHours>(`/branches/${branchId}/working-hours`, input)).data;
/** 015 US5: `apply_to_matching` repeats the edit on every day whose range equals the original one. */
export const updateWorkingHours = async (id: string, input: Partial<Omit<WorkingHoursInput, 'break_start' | 'break_end'>> & { break_start?: string | null; break_end?: string | null; apply_to_matching?: boolean }): Promise<WorkingHours> =>
  (await api.put<WorkingHours>(`/working-hours/${id}`, input)).data;
/** 015 US5: the open ranges of `fromDay` replace whatever the target days have; returns the branch's full list. */
export const copyWorkingHours = async (branchId: string, fromDay: number, toDays: number[]): Promise<WorkingHours[]> =>
  (await api.post<WorkingHours[]>(`/branches/${branchId}/working-hours/copy`, { from_day: fromDay, to_days: toDays })).data;
export const removeWorkingHours = async (id: string): Promise<WorkingHours> => (await api.delete<WorkingHours>(`/working-hours/${id}`)).data;

// ---- holidays ----------------------------------------------------------------------------------

export interface Holiday {
  id: string;
  branch_id: string;
  name: string;
  date: string;
  is_recurring: boolean;
  notes: string | null;
}

export interface HolidayInput {
  name: string;
  date: string;
  is_recurring?: boolean;
  notes?: string;
}

export const listHolidays = async (branchId: string): Promise<Holiday[]> => (await api.get<Holiday[]>(`/branches/${branchId}/holidays`)).data;
export const createHoliday = async (branchId: string, input: HolidayInput): Promise<Holiday> => (await api.post<Holiday>(`/branches/${branchId}/holidays`, input)).data;
/** 015 US5: one holiday per day from `date` to `end_date` (at most 30 days on). */
export const createHolidayRange = async (branchId: string, input: HolidayInput & { end_date: string }): Promise<Holiday[]> =>
  (await api.post<Holiday[]>(`/branches/${branchId}/holidays/range`, input)).data;
/** 015 US5: the source branch's upcoming and recurring holidays, minus dates already recorded. */
export const copyHolidays = async (branchId: string, sourceBranchId: string): Promise<{ created: Holiday[]; skipped: string[] }> =>
  (await api.post<{ created: Holiday[]; skipped: string[] }>(`/branches/${branchId}/holidays/copy`, { source_branch_id: sourceBranchId })).data;
export const removeHoliday = async (id: string): Promise<Holiday> => (await api.delete<Holiday>(`/holidays/${id}`)).data;
