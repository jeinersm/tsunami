// Signing up and canceling in the app with TeamUp behind it (supabase/functions/_shared/teamup_signup.ts), against a
// real local Postgres with all migrations. TeamUp is a made-up one. Run: deno task test:functions
import { assert, assertEquals } from "jsr:@std/assert@1";
import { type Answer, cancel, signUp } from "../../supabase/functions/_shared/teamup_signup.ts";
import { freshDatabase, player, rpcFor, type Sql } from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_teamup_signup");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };
type Call = { method: string; path: string; query: URLSearchParams; body: Record<string, unknown> | null };
type Reply = object | number | "lost";

// Answers each request by what it is for. A number is a status with TeamUp's kind of error; "lost" never answers.
function teamup(answers: Record<string, Reply | ((c: Call) => Reply)>) {
  const calls: Call[] = [];
  const fetcher = (href: string, init: RequestInit) => {
    const url = new URL(href), last = url.pathname.split("/").at(-1)!;
    const call = {
      method: init.method ?? "GET",
      path: url.pathname.replace("/api/v2/", ""),
      query: url.searchParams,
      body: init.body ? JSON.parse(String(init.body)) : null,
    };
    calls.push(call);
    const kind = /^\d+$/.test(last) ? "event" : last, found = answers[kind];
    const r = typeof found === "function" ? found(call) : found;
    if (r === "lost" || r === undefined) return Promise.reject(new TypeError("connection reset"));
    return Promise.resolve(
      typeof r === "number"
        ? Response.json({ code: "event_full", message: "No, Casey Copy" }, { status: r })
        : Response.json(r),
    );
  };
  return { calls, fetcher, posts: () => calls.filter((c) => c.method === "POST") };
}
const OPEN = { id: 1, status: "active", is_full: false, max_occupancy: 20, attending_count: 3 };
const plan = (id: number, more = {}) => ({
  id,
  name: "Plan " + id,
  start_date: "2026-01-01",
  expiration_date: null,
  usage_summary: { is_unlimited: false, remaining_count: 3 },
  ...more,
});
const UNLIMITED = { usage_summary: { is_unlimited: true, remaining_count: null } };

let next = 0;
// A player TeamUp knows, and a practice TeamUp has, with signups going through the app.
async function ready() {
  const n = ++next, user = await player(sql, "Casey" + n);
  const starts = new Date(Date.now() + (3 + n) * 86_400_000);
  const [{ id: practice }] = await sql`insert into public.practices (title, starts_at, ends_at, opens_at)
    values ('MLK Pool', ${starts}, ${new Date(starts.getTime() + 5_400_000)}, now() - interval '1 day') returning id`;
  await sql`update public.settings set teamup_signups_at = now(), teamup_behind = true`;
  await sql`update teamup.copy set on_at = now(), worked_at = now(), tried_at = now()`;
  await sql`insert into teamup.events (id, class_type, starts_at, ends_at, url, role, practice_id)
    values (${n}, 'Practice', ${starts}, ${new Date(starts.getTime() + 5_400_000)},
      ${"https://goteamup.com/p/1/e/" + n}, 'field', ${practice})`;
  await sql`insert into teamup.customers (email, name, linked_user, teamup_id)
    values (${`casey${n}@example.test`}, 'Casey Copy', ${user}, ${900 + n})`;
  const go = (t: ReturnType<typeof teamup>) =>
    signUp({ rpc, token: "key", fetcher: t.fetcher }, user, practice, "field");
  const spots = async () =>
    (await sql`select status, late_cancel from public.signups where user_id = ${user} order by created_at`)
      .map((r) => r.status + (r.late_cancel ? "/late" : ""));
  return { user, practice, n, go, spots, url: "https://goteamup.com/p/1/e/" + n };
}
const why = (a: Answer) => ("go" in a ? a.why : "has a spot");

Deno.test("a membership in TeamUp covers it: booked there, then shown here", opts, async () => {
  const p = await ready();
  const t = teamup({
    event: OPEN,
    customer_memberships: {
      results: [plan(1), plan(2, UNLIMITED), plan(3, { ...UNLIMITED, expiration_date: "2026-06-01" })],
    },
    register: { attendance: 5001 },
  });
  const a = await p.go(t);
  assert("ok" in a && a.signup_id);
  assertEquals(await p.spots(), ["confirmed"]);
  assertEquals(t.posts().length, 1);
  assertEquals(t.posts()[0].path, `events/${p.n}/register`);
  // The unlimited one first, and never one that has ended.
  assertEquals(t.posts()[0].body, { customer: 900 + p.n, customer_membership: 2 });
  assertEquals(t.calls[1].query.get("customer"), String(900 + p.n));
});

Deno.test("nothing that covers it, or no room: sent to TeamUp's page, and nothing is booked", opts, async () => {
  for (
    const [answers, reason] of [
      [{ event: OPEN, customer_memberships: { results: [] } }, "pay"],
      [{
        event: OPEN,
        customer_memberships: { results: [plan(1, { usage_summary: { is_unlimited: false, remaining_count: 0 } })] },
      }, "pay"],
      [{ event: { ...OPEN, attending_count: 20 } }, "full"],
      [{ event: { ...OPEN, is_full: true } }, "full"],
      [{ event: { ...OPEN, status: "cancelled" } }, "not_ready"],
      [{ event: "lost" }, "not_ready"],
      [{ event: 403 }, "refused"],
      [{ event: OPEN, customer_memberships: { results: [plan(1)] }, register: 400 }, "refused"],
    ] as [Record<string, Reply>, string][]
  ) {
    const p = await ready(), t = teamup(answers), a = await p.go(t);
    assertEquals(why(a), reason);
    assertEquals("go" in a && a.go, p.url);
    assertEquals(await p.spots(), []);
    assertEquals(t.posts().length, answers.register ? 1 : 0);
  }
});

Deno.test("a membership TeamUp won't take is followed by the next one", opts, async () => {
  const p = await ready();
  const t = teamup({
    event: OPEN,
    customer_memberships: { results: [plan(1, UNLIMITED), plan(2)] },
    register: (c) => (c.body!.customer_membership === 1 ? 400 : { attendance: 5002 }),
  });
  assertEquals(why(await p.go(t)), "has a spot");
  assertEquals(t.posts().map((c) => c.body!.customer_membership), [1, 2]);
});

Deno.test("an answer that got lost: TeamUp is asked what it has, and it isn't booked twice", opts, async () => {
  for (const register of ["lost", 502] as Reply[]) {
    const base = { event: OPEN, customer_memberships: { results: [plan(1), plan(2)] }, register };
    const had = await ready();
    const yes = teamup({ ...base, attendances: { results: [{ id: 6000 + had.n, status: "registered" }] } });
    assertEquals(why(await had.go(yes)), "has a spot");
    assertEquals(await had.spots(), ["confirmed"]);
    assertEquals(yes.posts().length, 1);
    for (const attendances of [{ results: [] }, "lost"] as Reply[]) {
      const not = await ready(), t = teamup({ ...base, attendances });
      assertEquals(why(await not.go(t)), "unsure");
      assertEquals(await not.spots(), []);
      assertEquals(t.posts().length, 1);
    }
  }
});

Deno.test(
  "trying again after a lost answer: the spot TeamUp already gave is shown, not booked again",
  opts,
  async () => {
    const p = await ready(), base = { event: OPEN, customer_memberships: { results: [plan(1)] } };
    assertEquals(why(await p.go(teamup({ ...base, register: "lost", attendances: "lost" }))), "unsure");
    const someone = { id: 1, status: "registered", event: p.n, customer: 1 };
    const t = teamup({
      ...base,
      attendances: { results: [someone, { id: 8000 + p.n, status: "registered", event: p.n, customer: 900 + p.n }] },
    });
    assertEquals(why(await p.go(t)), "has a spot");
    assertEquals(t.posts().length, 0);
    assertEquals(await p.spots(), ["confirmed"]);
    const [{ attendance }] =
      await sql`select attendance from teamup.asks where user_id = ${p.user} and answer = 'done'`;
    assertEquals(Number(attendance), 8000 + p.n);
  },
);

Deno.test("two people after the last spot: TeamUp is asked for only one of them", opts, async () => {
  const p = await ready(), other = await player(sql, "Last" + p.n);
  await sql`insert into teamup.customers (email, name, linked_user, teamup_id)
    values (${`last${p.n}@example.test`}, 'Last Copy', ${other}, ${9000 + p.n})`;
  await sql`update public.practices set field_cap = 1 where id = ${p.practice}`;
  const t = teamup({
    event: OPEN,
    customer_memberships: { results: [plan(1)] },
    register: (c) => ({ attendance: 9000 + Number(c.body!.customer) }),
  });
  const said = await Promise.all(
    [p.user, other].map((u) => signUp({ rpc, token: "key", fetcher: t.fetcher }, u, p.practice, "field")),
  );
  assertEquals(said.map(why).sort(), ["full", "has a spot"]);
  assertEquals(t.posts().length, 1);
});

Deno.test("canceling: TeamUp first, late by TeamUp's deadline, and kept when TeamUp doesn't answer", opts, async () => {
  for (
    const [hours, answers, after] of [
      [48, { unregister: { attendance: 1, late: "False" } }, "cancelled"],
      [-1, { unregister: { attendance: 1, late: "True" } }, "cancelled/late"],
      [48, { unregister: "lost", attendances: { results: [] } }, "cancelled"],
      [48, { unregister: "lost", attendances: "lost" }, "confirmed"],
      [48, { unregister: 400, attendances: { results: [{ id: 1, status: "registered" }] } }, "confirmed"],
    ] as [number, Record<string, Reply>, string][]
  ) {
    const p = await ready();
    const made = await p.go(teamup({
      event: OPEN,
      customer_memberships: { results: [plan(1)] },
      register: { attendance: 7000 + p.n },
    }));
    assert("ok" in made);
    const event = { id: 1, late_cancel_deadline: new Date(Date.now() + hours * 3_600_000).toISOString() };
    const look = teamup({ event });
    const seen = await cancel({ rpc, token: "key", fetcher: look.fetcher }, p.user, made.signup_id!, true);
    assertEquals("ok" in seen && seen.late, hours < 0);
    assertEquals([look.posts().length, ...await p.spots()], [0, "confirmed"]);
    const t = teamup({ event, ...answers });
    await cancel({ rpc, token: "key", fetcher: t.fetcher }, p.user, made.signup_id!, false);
    assertEquals(await p.spots(), [after]);
    assertEquals(t.posts()[0].body, { customer: 900 + p.n, is_late_cancel: hours < 0 });
  }
});

Deno.test("someone who signs up in TeamUp itself can't be booked from here", opts, async () => {
  const p = await ready(), t = teamup({});
  await sql`update public.settings set teamup_behind = false`;
  const said = await p.go(t).then(() => "", (e) => String(e.message));
  assert(/has changed/.test(said), said);
  assertEquals(t.calls.length, 0);
});
