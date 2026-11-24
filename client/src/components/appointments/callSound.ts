/**
 * 041 (MVP v1.40 §8 rule 26; research R7): the call chime — two short tones made in the browser (Web Audio), no audio file and
 * no dependency. Browsers play sound only after the page has had a click or a key press: `noteInteraction` records the first
 * one on a board, the waiting-hall screen's *Start* calls `unlockSound`, and `playChime` stays silent before either.
 */
let context: AudioContext | null = null;
let interacted = false;

export const noteInteraction = () => {
  interacted = true;
};

export const hasInteracted = () => interacted;

const audio = (): AudioContext | null => {
  if (context) return context;
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  context = new Ctor();
  return context;
};

/** The hall screen's *Start*: the click that lets the page make sound from now on. */
export const unlockSound = () => {
  interacted = true;
  void audio()?.resume().catch(() => undefined);
};

/**
 * A short two-tone chime (high, then lower), or nothing before the page was used or without Web Audio. Owner's request
 * 2026-11-23: the hall screen's chime is `loud` — three tones, louder, played twice — so a waiting room hears it from a TV.
 */
export const playChime = (options: { loud?: boolean; quiet?: boolean } = {}) => {
  if (!interacted) return;
  const ctx = audio();
  if (!ctx) return;
  void ctx.resume().catch(() => undefined);
  const tones = options.loud ? [988, 784, 659] : [880, 660];
  const volume = options.loud ? 0.6 : options.quiet ? 0.08 : 0.25;
  const rounds = options.loud ? 2 : 1;
  const step = 0.28;
  const round = tones.length * step + 0.35;
  for (let r = 0; r < rounds; r += 1) {
    const start = ctx.currentTime + r * round;
    tones.forEach((frequency, i) => {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      const at = start + i * step;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(volume, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
      oscillator.connect(gain).connect(ctx.destination);
      oscillator.start(at);
      oscillator.stop(at + 0.32);
    });
  }
};
