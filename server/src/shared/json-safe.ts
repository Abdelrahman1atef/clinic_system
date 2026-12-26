/**
 * The **wire** shape of a read response: what `res.json` will produce, not what this code holds.
 *
 * The two are different things and the type describes only the second one. Before serialisation a money or quantity field is a
 * `bigint` and a timestamp is a `Date`; after `res.json` has run the replacer they are a decimal string and an ISO string. A
 * function typed `WireJson<T>` returns the value it was given, so reading the type as a description of the value in hand is the
 * mistake this name exists to prevent - arithmetic on the field still fails to compile, which is the point, and a runtime string
 * method on it still fails, which is the price of the guarantee living at the boundary.
 *
 * `res.json` is `JSON.stringify`, which throws on a BigInt, so an endpoint that returned a quantity or an amount straight out of
 * the table answered 500 with an empty body - `GET /procurement/requests/:id` (its lines) and the quote comparison (its totals)
 * both did (#857, #888). The convention everywhere else in this codebase is a decimal string for money and milli-units, and
 * `WireJson<T>` is that convention written as a type: a bigint reads as a string, and so does a `Date`, because that is what the
 * wire carries for both.
 *
 * The conversion itself is not done here. The envelope's replacer (`bigintSafe`, installed once on the app as
 * `app.set('json replacer', bigintSafe)`) runs at every `res.json` including the one `audit.middleware.ts` wraps, so no route has
 * to remember it and a new call site cannot forget it. This wrapper used to do the conversion itself, as
 * `JSON.parse(JSON.stringify(value, replacer))` - a round trip, which is not a cast: it copied the row, turned every `Date` into a
 * string inside the service, and dropped any key whose value was `undefined`. A serialiser with side effects was standing in for a
 * type. Now it asserts and returns the value it was given.
 */
export type WireJson<T> = T extends bigint ? string
  : T extends Date ? string
  : T extends readonly (infer U)[] ? WireJson<U>[]
  : T extends object ? { [K in keyof T]: WireJson<T[K]> }
  : T;

/** The assertion that a read may be put through `res.json`. It returns the value it was given: see the type above. */
export const jsonSafe = <T>(value: T): WireJson<T> => value as unknown as WireJson<T>;
