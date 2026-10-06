import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Minimal surface of the browser's SpeechRecognition the hook needs — not every vendor implements every field
 * (notably `processLocally`), so everything beyond start/stop/the event handlers is optional.
 */
interface SpeechRecognitionLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  processLocally?: boolean;
  start(): void;
  stop(): void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = (new () => SpeechRecognitionLike) & { available?: (opts: { langs: string[] }) => Promise<string> };

const ctor = (): SpeechRecognitionCtor | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null) as SpeechRecognitionCtor | null;
};

/** R24 — Firefox has no constructor at all; a present-but-unreliable one (Edge) is still treated as supported. */
export const isDictationSupported = (): boolean => ctor() !== null;

export interface UseDictationOptions {
  lang: 'en' | 'ar';
  onUtterance: (text: string) => void;
  onError?: (error: string) => void;
}

export interface UseDictationResult {
  supported: boolean;
  listening: boolean;
  /** `true` once the browser has confirmed on-device recognition for this language (R24's notice text). */
  onDevice: boolean;
  start: () => void;
  stop: () => void;
}

const BCP47: Record<'en' | 'ar', string> = { en: 'en-US', ar: 'ar-SA' };

/**
 * Spec §10 FR-070 (021 US10, research R24): wraps `SpeechRecognition` — continuous, interim results off, one
 * `onUtterance(text)` per final result. `processLocally: true` is requested for English when the browser's
 * on-device support check resolves; Arabic is never on-device in Chrome today, so `onDevice` stays `false` for it.
 */
export const useDictation = ({ lang, onUtterance, onError }: UseDictationOptions): UseDictationResult => {
  const [listening, setListening] = useState(false);
  const [onDevice, setOnDevice] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const onUtteranceRef = useRef(onUtterance);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onUtteranceRef.current = onUtterance;
    onErrorRef.current = onError;
  });

  const supported = isDictationSupported();

  useEffect(() => {
    if (!supported || lang !== 'en') {
      setOnDevice(false);
      return;
    }
    const Ctor = ctor();
    let cancelled = false;
    Ctor?.available?.({ langs: [BCP47.en] })
      .then((result: string) => {
        if (!cancelled) setOnDevice(result === 'available');
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [supported, lang]);

  const stop = useCallback(() => {
    recognitionRef.current?.stop();
  }, []);

  const start = useCallback(() => {
    const Ctor = ctor();
    if (!Ctor) return;
    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.lang = BCP47[lang];
    if (lang === 'en') recognition.processLocally = true;
    recognition.onresult = (event) => {
      const last = event.results[event.results.length - 1];
      const transcript = last?.[0]?.transcript;
      if (transcript) onUtteranceRef.current(transcript);
    };
    recognition.onerror = (event) => onErrorRef.current?.(event.error);
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }, [lang]);

  useEffect(() => stop, [stop]);

  return { supported, listening, onDevice, start, stop };
};
