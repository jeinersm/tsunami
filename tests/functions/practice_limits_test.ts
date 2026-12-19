// The practice table's own rules (20261219010000_practice_limits.sql): the spot limit never drops below the spots
// booked or held, and one pool has one practice per start time, whichever screen or script makes the change.
// Run: deno task test:functions
import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { bootcamp, claim, freshDatabase, player, practice, rpcFor, type Sql, uniq } from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_limits");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };
const FIELD_LOW = "Field limit is below the number of booked or held spots.";
const SLOT_TAKEN = "A practice at this pool already starts at that time.";

const setCap = (id: string, cap: number) => sql`update public.practices set field_cap = ${cap} where id = ${id}`.then(() => "saved");
const pay = (signup: string) =>
  rpc<{ ok: boolean }>("confirm_paid", { p_signup: signup, p_intent: uniq("pi"), p_session: null, p_amount: 1500, p_receipt: null });
const confirmed = async (id: string) =>
  (await sql`select count(*)::int as n from public.signups where practice_id = ${id} and status = 'confirmed'`)[0].n;

// Resolves once another connection is waiting for a lock, so a race is tested at the moment it matters.
async function someoneWaits() {
  for (let i = 0; i < 200; i++) {
    const [r] = await sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`;
    if (r.n > 0) return;
    await new Promise((res) => setTimeout(res, 10));
  }
  throw new Error("Nothing waited for a lock.");
}
// Runs `work` in a transaction that stays open until `finish` is called.
async function openTransaction(work: (tx: Sql) => Promise<unknown>) {
  let finish!: () => void, ready!: () => void;
  const gate = new Promise<void>((r) => finish = r), started = new Promise<void>((r) => ready = r);
  const done = sql.begin(async (tx) => {
    await work(tx as unknown as Sql);
    ready();
    await gate;
  });
  await Promise.race([started, done]);
  return async () => {
    finish();
    await done;
  };
}

Deno.test("the limit can't go below booked and held spots, so a held player who pays never overfills it", opts, async () => {
  const id = await practice(sql, { fieldCap: 3 });
  const spots = [];
  for (const name of ["Ana", "Ben", "Cal"]) spots.push(await claim(sql, await player(sql, name), id));
  await pay(spots[0].id);
  await pay(spots[1].id);
  await assertRejects(() => setCap(id, 1), Error, FIELD_LOW);
  await assertRejects(() => setCap(id, 2), Error, FIELD_LOW);
  assertEquals((await pay(spots[2].id)).ok, true);
  assertEquals(await confirmed(id), 3);
});

Deno.test("the goalie limit follows the same rule", opts, async () => {
  const id = await practice(sql, { goalieCap: 2 });
  await claim(sql, await player(sql, "Gil"), id, "goalie");
  await assertRejects(() => sql`update public.practices set goalie_cap = 0 where id = ${id}`.then(() => {}), Error,
    "Goalie limit is below the number of booked or held spots.");
  await sql`update public.practices set goalie_cap = 1 where id = ${id}`;
});

Deno.test("an expired hold doesn't count, and an overfull practice can still be edited and raised", opts, async () => {
  const id = await practice(sql, { fieldCap: 3 });
  const spots = [];
  for (const name of ["Dee", "Eli", "Fay"]) spots.push(await claim(sql, await player(sql, name), id));
  await sql`update public.signups set hold_expires_at = now() - interval '1 minute' where id = ${spots[2].id}`;
  assertEquals(await setCap(id, 2), "saved");
  // Overfull from before this rule: not made worse, and not locked either.
  await sql`update public.signups set hold_expires_at = now() + interval '30 minutes' where id = ${spots[2].id}`;
  await sql`update public.practices set note = 'Bring a cap', field_cap = 2 where id = ${id}`;
  await assertRejects(() => setCap(id, 1), Error, FIELD_LOW);
  assertEquals(await setCap(id, 4), "saved");
});

Deno.test("lowering the limit waits for a signup in progress and counts it", opts, async () => {
  const id = await practice(sql, { fieldCap: 2 });
  await claim(sql, await player(sql, "Gus"), id);
  const hal = await player(sql, "Hal");
  const finish = await openTransaction(async (tx) => {
    await tx`select set_config('request.jwt.claim.sub', ${hal}, true)`;
    await tx`select public.claim_spot(${id}, 'field')`;
  });
  const lowering = setCap(id, 1).catch((e: Error) => e.message);
  await someoneWaits().finally(finish);
  assertEquals(await lowering, FIELD_LOW);
});

const add = (title: string, start: string, extra: Record<string, unknown> = {}) =>
  sql`insert into public.practices ${sql({ title, starts_at: start, ends_at: new Date(Date.parse(start) + 2 * 36e5).toISOString(), ...extra })} returning id`
    .then((r) => r[0].id as string);
const at = (days: number) => new Date(Date.UTC(2099, 0, days, 2, 45)).toISOString();

Deno.test("one practice per pool and start time, however it is added, moved or reopened", opts, async () => {
  const first = await add("Slot Pool", at(1));
  await assertRejects(() => add("Slot Pool", at(1)), Error, SLOT_TAKEN);
  const later = await add("Slot Pool", at(2));
  await assertRejects(() => sql`update public.practices set starts_at = ${at(1)} where id = ${later}`.then(() => {}), Error, SLOT_TAKEN);
  // Cancelling frees the slot; reopening needs it to be free still.
  await sql`update public.practices set cancelled = true where id = ${first}`;
  await add("Slot Pool", at(1));
  await assertRejects(() => sql`update public.practices set cancelled = false where id = ${first}`.then(() => {}), Error, SLOT_TAKEN);
  await sql`update public.practices set note = 'Lane 4' where id = ${later}`;
});

Deno.test("another pool, or an event or bootcamp at the same pool, can share the time", opts, async () => {
  await add("Shared Pool", at(3));
  await add("Other Pool", at(3));
  await add("Shared Pool", at(3), { kind: "event", name: "Cup", fee_cents: 3000 });
  await add("Shared Pool", at(3), { kind: "bootcamp", name: "Basics", fee_cents: 3000 });
  await bootcamp(sql);
});

Deno.test("two admins adding the same practice at the same moment end up with one", opts, async () => {
  const finish = await openTransaction((tx) =>
    tx`insert into public.practices (title, starts_at, ends_at) values ('Race Pool', ${at(4)}, ${at(5)})`);
  const second = add("Race Pool", at(4)).then(() => "added", () => "refused");
  await someoneWaits().finally(finish);
  assertEquals(await second, "refused");
  assertEquals((await sql`select count(*)::int as n from public.practices where title = 'Race Pool'`)[0].n, 1);
});

Deno.test({ name: "close database", ...opts, fn: async () => { await sql.end(); } });
