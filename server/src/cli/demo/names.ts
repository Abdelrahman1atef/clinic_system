/**
 * 026 (R30, D18): fictional bilingual name lists for the demo clinic — never a real person's name. Deterministic
 * (picked by index, not `Math.random()`) so the same `--size` always produces the same roster.
 */

// #250: the demo clinic is Egyptian, because the market being sold to is Egyptian and the walkthrough screenshots were showing Saudi names, Saudi numbers and
// riyals to the owner of an Egyptian product. Same determinism, same rule that no name is a real person's.
export const FIRST_NAMES_EN = [
  'Sara', 'Omar', 'Mariam', 'Yousef', 'Nour', 'Khaled', 'Reem', 'Fady', 'Hoda', 'Ahmed', 'Maha', 'Sherif', 'Dina',
  'Mostafa', 'Layla', 'Tarek', 'Gana', 'Ramy', 'Amal', 'Hany', 'Rana', 'Hassan', 'Aya', 'Mina', 'Shaimaa', 'Hazem',
  'Nada', 'Karim', 'Salma', 'Ziad',
] as const;

export const FIRST_NAMES_AR = [
  'سارة', 'عمر', 'مريم', 'يوسف', 'نور', 'خالد', 'ريم', 'فادي', 'هدى', 'أحمد', 'مها', 'شريف', 'دينا',
  'مصطفى', 'ليلى', 'طارق', 'جنى', 'رامي', 'أمل', 'هاني', 'رنا', 'حسن', 'آية', 'مينا', 'شيماء', 'حازم',
  'ندى', 'كريم', 'سلمى', 'زياد',
] as const;

export const LAST_NAMES_EN = [
  'El-Sayed', 'Abdelrahman', 'Fahmy', 'Zaki', 'Shoukry', 'El-Masry', 'Hegazy', 'Mansour',
  'Rashad', 'Abdelaziz', 'El-Sharkawy', 'Nassar',
] as const;

export const LAST_NAMES_AR = [
  'السيد', 'عبدالرحمن', 'فهمي', 'زكي', 'شكري', 'المصري', 'حجازي', 'منصور',
  'رشاد', 'عبدالعزيز', 'الشرقاوي', 'نصار',
] as const;

/** Deterministic pick — `index` is the patient's (or staff member's) 1-based position. */
export const nameOf = (index: number): { first: string; first_ar: string; last: string; last_ar: string } => {
  const fi = index % FIRST_NAMES_EN.length;
  const li = Math.floor(index / FIRST_NAMES_EN.length) % LAST_NAMES_EN.length;
  return { first: FIRST_NAMES_EN[fi], first_ar: FIRST_NAMES_AR[fi], last: LAST_NAMES_EN[li], last_ar: LAST_NAMES_AR[li] };
};

/** `+2010000xxxxx` — an Egyptian mobile prefix with a reserved test range (R30), never a real subscriber number. */
export const demoPhone = (index: number): string => `+2010000${String(index).padStart(5, '0')}`;
