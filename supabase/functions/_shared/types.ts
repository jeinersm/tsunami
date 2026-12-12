// Types shared by the functions and their tests. No imports with side effects, so tests can load them.
export type Rpc = <T = unknown>(fn: string, args: Record<string, unknown>) => Promise<T>;
export const idOf = (x: string | { id: string } | null | undefined) => (typeof x === "string" ? x : x?.id ?? null);
