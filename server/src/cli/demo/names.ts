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
  'El-Sayed', 'Fahmy', 'Zaki', 'Shoukry', 'El-Masry', 'Hegazy', 'Mansour', 'Barakat',
  'Rashad', 'Abdelaziz', 'El-Sharkawy', 'Nassar',
] as const;

export const LAST_NAMES_AR = [
  'السيد', 'فهمي', 'زكي', 'شكري', 'المصري', 'حجازي', 'منصور', 'بركات',
  'رشاد', 'عبدالعزيز', 'الشرقاوي', 'نصار',
] as const;

/** Deterministic pick — `index` is the patient's (or staff member's) 1-based position. */
export const nameOf = (index: number): { first: string; first_ar: string; last: string; last_ar: string } => {
  const fi = index % FIRST_NAMES_EN.length;
  const li = Math.floor(index / FIRST_NAMES_EN.length) % LAST_NAMES_EN.length;
  return { first: FIRST_NAMES_EN[fi], first_ar: FIRST_NAMES_AR[fi], last: LAST_NAMES_EN[li], last_ar: LAST_NAMES_AR[li] };
};

/**
 * A fictional Egyptian number that cannot be dialled: `+20` followed by a national number starting with `0`, which E.164 does not allow - Egyptian mobile
 * numbers begin 10, 11, 12 or 15 and landlines with an area code, so no `+20 0…` number exists to ring. The previous value used the live Vodafone prefix `10`
 * and called it a reserved test range; nothing in the tree documents such a block for Egypt, and inventing one is how demo data ends up as somebody's phone.
 */
export const demoPhone = (index: number): string => `+200${String(index).padStart(9, '0')}`;
