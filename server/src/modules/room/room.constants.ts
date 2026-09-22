import { $Enums } from '@prisma/client';

export const ROOM_TYPES = Object.values($Enums.RoomType) as readonly $Enums.RoomType[];
export const ROOM_STATUSES = Object.values($Enums.RoomStatus) as readonly $Enums.RoomStatus[];

export const ROOM_FIELDS = ['name', 'code', 'type', 'capacity', 'status', 'notes'] as const;
