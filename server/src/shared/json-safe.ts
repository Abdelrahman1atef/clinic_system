/**
 * The type of a read response that is safe to put through `res.json`, and the assertion that says so.
 *
 * `res.json` is `JSON.stringify`, which throws on a BigInt, so an endpoint that returned a quantity or an amount straight out of
 * the table answered 500 with an empty body - `GET /procurement/requests/:id` (its lines) and the quote comparison (its totals)
 * both did (#857, #888). The convention everywhere else in this codebase is a decimal string for money and milli-units, and
 * `JsonSafe<T>` is that convention written as a type: a bigint reads as a string, and so does a `Date`, because that is what the
 * wire carries for both.
 *
 * The conversion itself is not done here. The envelope's replacer (`bigintSafe`, installed once on the app as
 * `app.set('json replacer', bigintSafe)`) runs at every `res.json` including the one `audit.middleware.ts` wraps, so no route has
 * to remember it and a new call site cannot forget it. This wrapper used to do the conversion itself, as
 * `JSON.parse(JSON.stringify(value, replacer))` - a round trip, which is not a cast: it copied the row, turned every `Date` into a
 * string inside the service, and dropped any key whose value was `undefined`. A serialiser with side effects was standing in for a
 * type. Now it asserts and returns the value it was given.
 */
export type JsonSafe<T> = T extends bigint ? string
  : T extends Date ? string
  : T extends readonly (infer U)[] ? JsonSafe<U>[]
  : T extends object ? { [K in keyof T]: JsonSafe<T[K]> }
  : T;

export const jsonSafe = <T>(value: T): JsonSafe<T> => value as unknown as JsonSafe<T>;
