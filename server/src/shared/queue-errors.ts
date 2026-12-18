import { UnrecoverableError as BullUnrecoverableError } from 'bullmq';

/**
 * 079 (#269): the two things a job processor can say about its own outcome that the queue itself has to act on, said once for both backends.
 *
 * `UnrecoverableError` is BullMQ's own class, **extended rather than mirrored**. BullMQ decides "do not retry" with `instanceof` on its own class, so a separate
 * class would be retried four times by the hosted profile while the local one gave up at once - the two backends would disagree about the same failure, which is
 * exactly what the seam exists to prevent. Extending it costs one import of a class (no connection, no client) and buys three things: the hosted driver does
 * nothing at all and lets BullMQ recognise its own class; the database driver catches it and completes the job instead of letting it retry; and a module's `catch`
 * or `instanceof` sees one class whichever driver is behind it.
 *
 * The import is a **class only**: no client, no connection, no Redis. It is here rather than in the hosted driver because the class a module throws has to be the
 * one BullMQ recognises, and a module cannot know which driver is behind the seam.
 */
export class UnrecoverableError extends BullUnrecoverableError {}

/**
 * Park this job until `retryAt` **without using an attempt** - the message worker's send window. A processor throws it; each driver parks the job the way its
 * backend parks a job: BullMQ moves it to delayed and throws its own `DelayedError`, the database driver re-sends it with `startAfter` and completes the row it
 * was holding. The processor never sees a token, a `moveToDelayed` or a backend's delayed-error type, which is what the message worker used to need.
 */
export class JobDeferred extends Error {
  constructor(readonly retryAt: Date) {
    super(`job deferred until ${retryAt.toISOString()}`);
    this.name = 'JobDeferred';
  }
}
