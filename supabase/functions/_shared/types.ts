// Types shared by the functions and their tests. No imports with side effects, so tests can load them.
import type { DbFunctionReturns, DbFunctions } from "./db_types.ts";

// One call to a database function: its name and exactly the arguments it takes, from the generated db_types.ts. A
// name the database doesn't have, an argument it doesn't take, or a missing one it needs fails `deno task check`.
export type RpcCall = { [F in keyof DbFunctions]: [fn: F, args: DbFunctions[F]] }[keyof DbFunctions];
export type Rpc = <T = undefined, F extends keyof DbFunctions = keyof DbFunctions>(
  ...call: [fn: F, args: DbFunctions[F]]
) => Promise<T extends undefined ? DbFunctionReturns[F] : T>;
export const idOf = (x: string | { id: string } | null | undefined) => (typeof x === "string" ? x : x?.id ?? null);
