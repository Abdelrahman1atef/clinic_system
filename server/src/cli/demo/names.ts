/**
 * 026 (R30, D18): fictional bilingual name lists for the demo clinic — never a real person's name. Deterministic
 * (picked by index, not `Math.random()`) so the same `--size` always produces the same roster.
 */

export const FIRST_NAMES_EN = [
  'Sara', 'Omar', 'Lama', 'Yousef', 'Noura', 'Khalid', 'Reem', 'Faisal', 'Hind', 'Abdullah', 'Maha', 'Saad', 'Dana',
  'Fahad', 'Lina', 'Turki', 'Jana', 'Rayan', 'Amal', 'Nasser', 'Rana', 'Hamad', 'Alia', 'Bandar', 'Shatha', 'Majed',
  'Nada', 'Sultan', 'Wejdan', 'Ziyad',
] as const;

export const FIRST_NAMES_AR = [
  'سارة', 'عمر', 'لمى', 'يوسف', 'نورة', 'خالد', 'ريم', 'فيصل', 'هند', 'عبدالله', 'مها', 'سعد', 'دانة',
  'فهد', 'لينا', 'تركي', 'جنى', 'ريان', 'أمل', 'ناصر', 'رنا', 'حمد', 'عالية', 'بندر', 'شذى', 'ماجد',
  'ندى', 'سلطان', 'وجدان', 'زياد',
] as const;

export const LAST_NAMES_EN = [
  'Al-Fahad', 'Al-Harbi', 'Al-Dossari', 'Al-Zahrani', 'Al-Qahtani', 'Al-Shamrani', 'Al-Mutairi', 'Al-Subaie',
  'Al-Rashid', 'Al-Amri', 'Al-Ghamdi', 'Al-Otaibi',
] as const;

export const LAST_NAMES_AR = [
  'الفهد', 'الحربي', 'الدوسري', 'الزهراني', 'القحطاني', 'الشمراني', 'المطيري', 'السبيعي',
  'الرشيد', 'العمري', 'الغامدي', 'العتيبي',
] as const;

/** Deterministic pick — `index` is the patient's (or staff member's) 1-based position. */
export const nameOf = (index: number): { first: string; first_ar: string; last: string; last_ar: string } => {
  const fi = index % FIRST_NAMES_EN.length;
  const li = Math.floor(index / FIRST_NAMES_EN.length) % LAST_NAMES_EN.length;
  return { first: FIRST_NAMES_EN[fi], first_ar: FIRST_NAMES_AR[fi], last: LAST_NAMES_EN[li], last_ar: LAST_NAMES_AR[li] };
};

/** `+9665000xxxxx` — a reserved test range (R30), never a real subscriber number. */
export const demoPhone = (index: number): string => `+9665000${String(index).padStart(5, '0')}`;
