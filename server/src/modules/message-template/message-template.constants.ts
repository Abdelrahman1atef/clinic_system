import { $Enums } from '@prisma/client';

/** 023 (MVP v1.18 §13 MessageTemplate, rule 10): the enum values the validators accept. */
export const TEMPLATE_TYPES = Object.values($Enums.MessageTemplateType) as readonly $Enums.MessageTemplateType[];
export const TEMPLATE_CHANNELS = Object.values($Enums.MessageChannel) as readonly $Enums.MessageChannel[];
export const TEMPLATE_LANGUAGES = ['ar', 'en'] as const;
export type TemplateLanguage = (typeof TEMPLATE_LANGUAGES)[number];

/** `GET /message-templates?active=` — Send-only callers always get `true` (contracts/endpoints.md *Templates*). */
export const ACTIVE_FILTERS = ['true', 'false', 'all'] as const;
export type ActiveFilter = (typeof ACTIVE_FILTERS)[number];

export const NAME_MAX = 120;
/** Rule 21: the provider-approved WhatsApp template's name (lower case, digits and underscores, as Meta names them). */
export const WHATSAPP_TEMPLATE_NAME = /^[a-z0-9_]{1,120}$/;

/** What a create / an update may send (mass-assignment guard). */
export const TEMPLATE_FIELDS = ['name', 'type', 'channel', 'language', 'subject', 'body', 'whatsapp_template_name', 'is_default', 'is_active'] as const;
