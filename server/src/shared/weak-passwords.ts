/**
 * 026 (R10, D6, FR-009): well-known / guessable passwords the production bootstrap refuses even when they meet
 * rule 7's complexity test (`Password1!` passes every character-class rule and is still the single most common
 * "complex-looking" password chosen in practice). Matched case-insensitively, with runs of digits ignored at the
 * end (`password1`, `Password123!` etc. all match `password`) — `shared/deployment.ts` would need this list too
 * small to bother stripping silently; so `isWeakPassword` below does the normalising, not this list.
 */
export const WEAK_PASSWORDS: readonly string[] = [
  // Generic top-breach passwords.
  'password', 'password1', 'password123', 'passw0rd', 'letmein', 'welcome', 'welcome1', 'qwerty', 'qwerty123',
  'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'abc123', 'abcd1234', 'iloveyou', 'monkey', 'dragon', 'football', 'baseball',
  'master', 'superman', 'batman', 'trustno1', 'sunshine', 'princess', 'admin', 'administrator', 'admin123',
  'root', 'toor', 'guest', 'guest123', 'default', 'changeme', 'change-me', 'changethis', 'temp1234', 'temporary',
  'test1234', 'testtest', 'demo1234', 'sample123', 'secret', 'secretkey', 'mypassword', 'mypassword1', 'newpassword',
  'letmein123', 'whatever', 'freedom', 'shadow', 'michael', 'jennifer', 'jordan23', 'hunter2', 'computer', 'internet',
  'login123', 'loginpassword', 'passphrase', 'opensesame', 'password!', 'password1!', 'password12', 'password1234',
  // Keyboard walks and sequences.
  '1234567890', '0123456789', '12345678', '123456789', '1q2w3e4r', '1qaz2wsx', 'qazwsx', 'zaq12wsx', 'asdf1234',
  'qweasdzxc', 'poiuytrewq', '1q2w3e', 'q1w2e3r4',
  // "Complex-looking" templates (capital + digit + symbol) that are still trivially guessed.
  'Password1!', 'Password123!', 'Welcome1!', 'Welcome123!', 'Admin123!', 'Qwerty123!', 'Changeme1!', 'Letmein1!',
  'Clinic123!', 'Clinic2026!', 'Owner123!', 'Owner2026!',
  // Clinic/medical-domain words an owner might reach for first.
  'clinic', 'clinic123', 'clinic2026', 'dental', 'dentalclinic', 'dentist', 'dentist123', 'myclinic', 'ourclinic',
  'clinicadmin', 'clinicowner', 'patients123', 'healthcare', 'medical123', 'doctor123', 'doctors123', 'smile123',
  'dentalcare', 'dentalhealth', 'toothfairy', 'brightsmile', 'healthyteeth', 'rootcanal', 'orthodontics',
  // Saudi/Gulf clinic-context words and transliterations an owner might try.
  'alclinic', 'eyada123', 'eyadah123', 'riyadh123', 'jeddah123', 'dammam123', 'ksa12345', 'saudi1234', 'saudiarabia',
  'arabia123', 'makkah123', 'madinah123',
  // Arabic-keyboard equivalents of common Latin patterns (same physical keys, different script).
  'ضشطصثقفغ', 'شسيبل', 'ئإةآ',
  // Repeats / trivial.
  '111111', '000000', '999999', 'aaaaaaaa', 'abcdefgh', '11111111', '22222222', 'asdasdasd',
] as const;

const DIGIT_SUFFIX = /\d+$/;
const normalise = (value: string): string => value.trim().toLowerCase().replace(DIGIT_SUFFIX, '');

const NORMALISED = new Set(WEAK_PASSWORDS.map(normalise));

/** True when `password` matches a known weak/guessable password, ignoring case and a trailing run of digits. */
export const isWeakPassword = (password: string): boolean => NORMALISED.has(normalise(password));
