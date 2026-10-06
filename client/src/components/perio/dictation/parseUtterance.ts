/**
 * Spec §10 FR-070 (021 US10, research R24): turns one recognised utterance into a grid action. Pure, no I/O —
 * `useDictation` feeds it interim-free final results, `DictationControl` shows `not_understood` / `out_of_range`
 * when it answers `null`.
 */

export type DictationCommand = 'bleeding' | 'pus' | 'plaque' | 'skip' | 'next_tooth' | 'undo' | 'stop';

export type DictationAction =
  | { type: 'value'; value: number; negative: boolean }
  | { type: 'command'; command: DictationCommand }
  | { type: 'tooth'; tooth: number; site: string | null }
  | { type: 'out_of_range' };

const MAX_VALUE = 15;

/** Western 0-9 and Arabic-Indic ٠-٩ digits, both ways. */
const digitsToWestern = (text: string) => text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));

const EN_NUMBERS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
};

/** Arabic cardinal 0-15, masculine and feminine forms accepted (speech output varies). */
const AR_NUMBERS: Record<string, number> = {
  'صفر': 0,
  'واحد': 1, 'واحدة': 1, 'إحدى': 1,
  'اثنان': 2, 'اثنين': 2, 'اثنتان': 2, 'اثنتين': 2,
  'ثلاثة': 3, 'ثلاث': 3,
  'أربعة': 4, 'أربع': 4,
  'خمسة': 5, 'خمس': 5,
  'ستة': 6, 'ست': 6,
  'سبعة': 7, 'سبع': 7,
  'ثمانية': 8, 'ثماني': 8,
  'تسعة': 9, 'تسع': 9,
  'عشرة': 10, 'عشر': 10,
  'أحد عشر': 11, 'إحدى عشر': 11,
  'اثنا عشر': 12, 'اثني عشر': 12,
  'ثلاثة عشر': 13, 'ثلاث عشر': 13,
  'أربعة عشر': 14, 'أربع عشر': 14,
  'خمسة عشر': 15, 'خمس عشر': 15,
};

const EN_COMMANDS: Record<string, DictationCommand> = {
  bleeding: 'bleeding', bleed: 'bleeding',
  pus: 'pus', suppuration: 'pus',
  plaque: 'plaque',
  skip: 'skip',
  'next tooth': 'next_tooth',
  undo: 'undo',
  stop: 'stop',
};

const AR_COMMANDS: Record<string, DictationCommand> = {
  'نزيف': 'bleeding',
  'صديد': 'pus',
  'لويحة': 'plaque',
  'تخطي': 'skip',
  'السن التالي': 'next_tooth',
  'تراجع': 'undo',
  'توقف': 'stop',
};

const EN_MINUS = /^minus\s+/i;
const AR_MINUS = /^ناقص\s+/;

const normalize = (text: string) => digitsToWestern(text.trim().toLowerCase()).replace(/\s+/g, ' ');

/** `tooth NN [site]` / `السن NN [site]` — `site` is returned as the examiner said it; the grid maps it. */
const TOOTH_PATTERN = /^(tooth|السن)\s+(\d+)\s*(.*)$/;

const numberValue = (token: string, lang: 'en' | 'ar'): number | null => {
  const direct = Number(token);
  if (token !== '' && Number.isInteger(direct)) return direct;
  const table = lang === 'ar' ? AR_NUMBERS : EN_NUMBERS;
  return token in table ? table[token] : null;
};

export const parseUtterance = (raw: string, lang: 'en' | 'ar'): DictationAction | null => {
  const text = normalize(raw);
  if (!text) return null;

  const commands = lang === 'ar' ? AR_COMMANDS : EN_COMMANDS;
  if (text in commands) return { type: 'command', command: commands[text] };
  // English commands stay recognised even in an Arabic session (R24 — no on-device Arabic recognition yet).
  if (text in EN_COMMANDS) return { type: 'command', command: EN_COMMANDS[text] };

  const tooth = TOOTH_PATTERN.exec(text);
  if (tooth) {
    const n = Number(tooth[2]);
    if (!Number.isInteger(n) || n < 1 || n > 32) return { type: 'out_of_range' };
    return { type: 'tooth', tooth: n, site: tooth[3].trim() || null };
  }

  const minus = (lang === 'ar' ? AR_MINUS : EN_MINUS).test(text);
  const rest = minus ? text.replace(lang === 'ar' ? AR_MINUS : EN_MINUS, '').trim() : text;
  const value = numberValue(rest, lang);
  if (value == null) return null;
  if (value < 0 || value > MAX_VALUE) return { type: 'out_of_range' };
  return { type: 'value', value, negative: minus };
};
