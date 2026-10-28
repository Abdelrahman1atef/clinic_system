import { $Enums } from '@prisma/client';

/** 053 (MVP v1.51 §28): the prescription module's fixed values. */

export const PRESCRIPTION_STATUSES = Object.values($Enums.PrescriptionStatus) as readonly $Enums.PrescriptionStatus[];
export const PAYMENT_ROUTES = Object.values($Enums.PrescriptionPaymentRoute) as readonly $Enums.PrescriptionPaymentRoute[];
export const QUANTITY_UNITS = Object.values($Enums.QuantityUnit) as readonly $Enums.QuantityUnit[];
export const PRINT_LANGUAGES = ['ar', 'en'] as const;

/** RX4 / RX6: lines of one prescription; diagnoses one may name. */
export const MAX_ITEMS = 10;
export const MAX_DIAGNOSES = 20;

/** RX7: `RX-YYYY-NNNNN`, yearly per organisation (the year of `issued_at` in the organisation's time zone). */
export const NUMBER_PREFIX = 'RX-';
export const SEQUENCE_BASE = 'prescription';
export const NUMBER_WIDTH = 5;

/** RX7: an 8-character verification code — Crockford base32 without I, L, O and U (never mistaken for 1 and 0). */
export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_LENGTH = 8;

/** RX8: cancel and correct reasons; RX10: the optional *Issue anyway* reason. */
export const REASON_MIN = 3;
export const REASON_MAX = 300;
export const ACK_REASON_MAX = 300;

export const NOTES_MAX = 500;
export const INSTRUCTIONS_MAX = 300;
export const PRN_REASON_MAX = 120;
export const INDICATION_MAX = 200;
export const MAX_DURATION_DAYS = 90;
export const MAX_DOSE = 99999;

/** RX9: a course is looked for this far back (the longest course is 90 days). */
export const COURSE_LOOKBACK_DAYS = MAX_DURATION_DAYS + 1;
/** RX7: a weight recorded within this many days is copied onto the prescription. */
export const WEIGHT_MAX_AGE_DAYS = 30;

/** What a line may carry (mass-assignment guard). Phase 1b: `mg_per_kg` (a child's weight dose, RX14). */
export const ITEM_FIELDS = [
  'drug_catalog_item_id', 'generic_name', 'generic_name_ar', 'form', 'strength', 'route', 'dose', 'dose_unit', 'frequency', 'prn', 'prn_reason',
  'duration_days', 'quantity', 'quantity_unit', 'instructions_en', 'instructions_ar', 'substitution_allowed', 'indication', 'mg_per_kg',
] as const;

/** The audit entity of a prescription (the drafts a cancelled visit discards and *Correct*'s new draft are recorded by the service). */
export const PRESCRIPTION_ENTITY = 'prescription';

// ---- phase 1b -----------------------------------------------------------------------------------------------------------

/** RX14: the largest mg/kg a line may carry (a typing guard; the entry's range is the warning). */
export const MAX_MG_PER_KG = 1000;
/** RX20: the hub's *Recent prescriptions* card shows the last three. */
export const RECENT_COUNT = 3;
/** RX17: the channels a prescription is sent on (§13); WhatsApp when the request names none. */
export const SEND_CHANNELS = Object.values($Enums.MessageChannel) as readonly $Enums.MessageChannel[];
export const DEFAULT_SEND_CHANNEL: $Enums.MessageChannel = 'whatsapp';
/** RX17: the template type of a prescription's message. */
export const PRESCRIPTION_TEMPLATE_TYPE: $Enums.MessageTemplateType = 'prescription';
