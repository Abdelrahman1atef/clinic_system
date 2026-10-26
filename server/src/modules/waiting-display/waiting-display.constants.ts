/** 044 (MVP v1.42 §8 rule 26): live hall screens per branch. */
export const MAX_LIVE_DISPLAYS = 5;

/** The audit entity of a hall-screen link (created and removed through the service — the key never reaches the log). */
export const DISPLAY_ENTITY_TYPE = 'waiting_display';

/** A screen's `last_seen_at` is written at most this often (the TV polls every 5 seconds). */
export const SEEN_EVERY_MS = 60_000;

/** Failed display keys from one address within a minute before 429 (a key has 256 random bits — this stops noise, not guessing). */
export const DISPLAY_FAILURES_PER_MINUTE = 30;
