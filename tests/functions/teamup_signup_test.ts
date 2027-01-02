// Signing up and canceling in the app with TeamUp behind it (supabase/functions/_shared/teamup_signup.ts), against a
// real local Postgres with all migrations. TeamUp is a made-up one. Run: deno task test:functions
import { assert, assertEquals } from "jsr:@std/assert@1";
import { type Answer, cancel, signUp } from "../../supabase/functions/_shared/teamup_signup.ts";
import { freshDatabase, player, rpcFor, type Sql } from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_teamup_signup");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };
type Call = { method: string; path: string; query: URLSearchParams; body: Record<string, unknown> | null };
type Reply = object | number | string;

// Answers each request by what it is for. A number is a status; text is one of TeamUp's codes with a 400, and "lost"
// never answers.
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
    const kind = /^\d+$/.test(last) ? url.pathname.split("/").at(-2)!.slice(0, -1) : last;
    const found = answers[kind] ?? (kind === "attendances" ? { results: [] } : undefined);
    const r = typeof found === "function" ? found(call) : found;
    if (r === "lost" || r === undefined) return Promise.reject(new TypeError("connection reset"));
    return Promise.resolve(
      typeof r !== "object"
        ? Response.json(
          { code: typeof r === "string" ? r : "invalid", message: "No, Casey Copy" },
          { status: typeof r === "string" ? 400 : r },
        )
        : Response.json(r),
    );
  };
  return { calls, fetcher, posts: () => calls.filter((c) => c.method === "POST") };
}
const OPEN = { id: 1, status: "active", is_full: false, max_occupancy: 20, attending_count: 3, waiting_count: 0 };
const plan = (id: number, more = {}) => ({
  id,
  name: "Plan " + id,
  start_date: "2026-01-01",
  expiration_date: null,
  membership: { id: 50 + id, type: "recurring_plan", name: "Monthly" },
  usage_summary: { is_unlimited: false, remaining_count: 3 },
  ...more,
});
const PACK = { membership: { id: 90, type: "pack", name: "5 practices" } };
const UNLIMITED = { usage_summary: { is_unlimited: true, remaining_count: null } };

let next = 0;
// A player TeamUp knows, and a practice TeamUp has, with signups going through the app.
async function ready() {
  const n = ++next, user = await player(sql, "Casey" + n);
  const starts = new Date(Date.now() + (3 + n) * 86_400_000);
  const [{ id: practice }] = await sql`insert into public.practices (title, starts_at, ends_at, opens_at)
    values ('MLK Pool', ${starts}, ${new Date(starts.getTime() + 5_400_000)}, now() - interval '1 day') returning id`;
  await sql`update public.settings set teamup_signups_at = now(), teamup_behind = true`;
  await sql`update teamup.copy set on_at = now(), worked_at = now(), tried_at = now(), read_from = now()`;
  await sql`insert into teamup.events (id, class_type, starts_at, ends_at, url, role, practice_id)
    values (${n}, 'Practice', ${starts}, ${new Date(starts.getTime() + 5_400_000)},
      ${"https://goteamup.com/p/1/e/" + n}, 'field', ${practice})`;
  await sql`insert into teamup.customers (email, name, linked_user, teamup_id)
    values (${`casey${n}@example.test`}, 'Casey Copy', ${user}, ${900 + n})`;
  await sql`insert into teamup.customer_numbers (number, customer)
    select teamup_id, id from teamup.customers where linked_user = ${user}`;
  // The practice in TeamUp, with room and at the same time.
  const event = { ...OPEN, id: n, starts_at: starts.toISOString() };
  const go = (t: ReturnType<typeof teamup>) =>
    signUp({ rpc, token: "key", fetcher: t.fetcher }, user, practice, "field");
  const spots = async () =>
    (await sql`select status, late_cancel from public.signups where user_id = ${user} order by created_at`)
      .map((r) => r.status + (r.late_cancel ? "/late" : ""));
  return { user, practice, n, event, go, spots, url: "https://goteamup.com/p/1/e/" + n };
}
const why = (a: Answer) => ("go" in a ? a.why : "has a spot");

Deno.test("a membership in TeamUp covers it: booked there, then shown here", opts, async () => {
  const p = await ready();
  const t = teamup({
    event: p.event,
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
  const asked = t.calls.find((c) => c.path === "customer_memberships")!;
  assertEquals(asked.query.get("owned_or_shared_with_customer"), String(900 + p.n));
  // Whether they have it already comes first, and whether there's room comes last.
  assertEquals(t.calls.map((c) => c.path), [
    "attendances",
    "customer_memberships",
    `events/${p.n}`,
    `events/${p.n}/register`,
  ]);
});

Deno.test("which membership: one that renews before a pack, and never a tag or an empty pack", opts, async () => {
  const p = await ready(), none = { usage_summary: { is_unlimited: false, remaining_count: 0 } };
  const named = (name: string) => ({ name, membership: { id: 1, type: "recurring_plan", name } });
  const t = teamup({
    event: p.event,
    customer_memberships: {
      results: [
        plan(1, { ...PACK, expiration_date: "2099-01-01" }),
        plan(2, { ...PACK, ...none }),
        plan(3, { ...named("Tsunami Member"), ...UNLIMITED }),
        plan(4, { ...named("Tsunami Waitlist"), ...UNLIMITED }),
        // Nothing left this month, but the practice can be next month.
        plan(5, none),
      ],
    },
    register: "membership_usage_restricted",
  });
  assertEquals(why(await p.go(t)), "pay");
  assertEquals(t.posts().map((c) => c.body!.customer_membership), [5, 1]);
});

Deno.test("nothing that covers it, or no room: sent to TeamUp's page, and nothing is booked", opts, async () => {
  const has = { customer_memberships: { results: [plan(1), plan(2, PACK)] } };
  for (
    const [answers, event, reason, posts] of [
      [{ customer_memberships: { results: [] } }, {}, "pay", 0],
      [{ customer_memberships: { results: [] } }, { is_full: true }, "full", 0],
      [has, { attending_count: 20 }, "full", 0],
      [has, { is_full: true }, "full", 0],
      // Someone on TeamUp's waitlist is next for a spot that just opened.
      [has, { attending_count: 19, waiting_count: 3 }, "full", 0],
      [has, { status: "cancelled" }, "not_ready", 0],
      [has, { starts_at: new Date().toISOString() }, "moved", 0],
      [has, { starts_at: null }, "moved", 0],
      [{ ...has, event: "lost" }, null, "not_ready", 0],
      [{ ...has, event: 403 }, null, "not_ready", 0],
      [{ ...has, event: 429 }, null, "busy", 0],
      [{ customer_memberships: 429 }, {}, "busy", 0],
      [{ ...has, attendances: "lost" }, {}, "not_ready", 0],
      // Only "this membership doesn't cover it" goes on to the pack.
      [{ ...has, register: "membership_not_applicable" }, {}, "pay", 2],
      [{ ...has, register: "event_full" }, {}, "full", 1],
      [{ ...has, register: "something_else" }, {}, "refused", 1],
      [{ ...has, register: 429 }, {}, "busy", 1],
      [{ ...has, register: 401 }, {}, "not_ready", 1],
      [{ ...has, register: 409 }, {}, "unsure", 1],
    ] as [Record<string, Reply>, object | null, string, number][]
  ) {
    const p = await ready(), t = teamup({ ...(event ? { event: { ...p.event, ...event } } : {}), ...answers });
    const a = await p.go(t);
    assertEquals(why(a), reason, JSON.stringify([answers, event]));
    assertEquals("go" in a && a.go, p.url);
    assertEquals(await p.spots(), []);
    assertEquals(t.posts().length, posts);
  }
});

Deno.test("a membership that doesn't cover it is followed by the next, three at most", opts, async () => {
  const p = await ready();
  const t = teamup({
    event: p.event,
    customer_memberships: { results: [plan(1, UNLIMITED), plan(2)] },
    register: (c) => (c.body!.customer_membership === 1 ? "membership_on_hold" : { attendance: 5002 }),
  });
  assertEquals(why(await p.go(t)), "has a spot");
  assertEquals(t.posts().map((c) => c.body!.customer_membership), [1, 2]);
  const many = await ready();
  const no = teamup({
    event: many.event,
    customer_memberships: { results: [1, 2, 3, 4, 5].map((x) => plan(x)) },
    register: "membership_on_hold",
  });
  assertEquals(why(await many.go(no)), "pay");
  assertEquals(no.posts().length, 3);
});

Deno.test("an answer that got lost: TeamUp is asked what it has, and it isn't booked twice", opts, async () => {
  for (const register of ["lost", 502] as Reply[]) {
    const base = { customer_memberships: { results: [plan(1), plan(2)] }, register };
    const had = await ready();
    let asked = 0;
    const yes = teamup({
      ...base,
      event: had.event,
      attendances: () => ({ results: asked++ ? [{ id: 6000 + had.n, status: "registered" }] : [] }),
    });
    assertEquals(why(await had.go(yes)), "has a spot");
    assertEquals(await had.spots(), ["confirmed"]);
    assertEquals(yes.posts().length, 1);
    for (const later of [{ results: [] }, "lost"] as Reply[]) {
      const not = await ready();
      let n = 0;
      const t = teamup({ ...base, event: not.event, attendances: () => (n++ ? later : { results: [] }) as object });
      assertEquals(why(await not.go(t)), "unsure");
      assertEquals(await not.spots(), []);
      assertEquals(t.posts().length, 1);
      // Another try waits for a copy that began after this one.
      const again = teamup(base), said = await not.go(again).then(() => "", (e) => String(e.message));
      assert(/still checking/.test(said), said);
      assertEquals(again.calls.length, 0);
    }
  }
});

Deno.test("a spot TeamUp already has is shown, not booked again", opts, async () => {
  const p = await ready(), someone = { id: 1, status: "registered", event: p.n, customer: 1 };
  const t = teamup({
    event: p.event,
    customer_memberships: { results: [plan(1)] },
    attendances: { results: [someone, { id: 8000 + p.n, status: "registered", event: p.n, customer: 900 + p.n }] },
  });
  assertEquals(why(await p.go(t)), "has a spot");
  assertEquals(t.posts().length, 0);
  assertEquals(await p.spots(), ["confirmed"]);
  const [{ attendance }] = await sql`select attendance from teamup.asks where user_id = ${p.user} and answer = 'done'`;
  assertEquals(Number(attendance), 8000 + p.n);
});

Deno.test(
  "two records in TeamUp for one person: both are checked, and either one's membership works",
  opts,
  async () => {
    const p = await ready();
    await sql`insert into teamup.customer_numbers (number, customer)
    select ${700 + p.n}, id from teamup.customers where linked_user = ${p.user}`;
    const t = teamup({
      event: p.event,
      customer_memberships: (c) => ({
        results: c.query.get("owned_or_shared_with_customer") === String(700 + p.n) ? [plan(4)] : [],
      }),
      register: { attendance: 5100 + p.n },
    });
    assertEquals(why(await p.go(t)), "has a spot");
    assertEquals(t.calls.filter((c) => c.path === "attendances").length, 2);
    assertEquals(t.posts()[0].body, { customer: 700 + p.n, customer_membership: 4 });
  },
);

Deno.test("TeamUp said yes but there's no spot here: they aren't told they're in", opts, async () => {
  const p = await ready();
  const t = teamup({
    event: p.event,
    customer_memberships: { results: [plan(1)] },
    register: { attendance: 5200 + p.n },
  });
  // Canceled here while TeamUp was being asked.
  const slow = async (url: string, init: RequestInit) => {
    if (url.endsWith("/register")) await sql`update public.practices set cancelled = true where id = ${p.practice}`;
    return await t.fetcher(url, init);
  };
  const a = await signUp({ rpc, token: "key", fetcher: slow }, p.user, p.practice, "field");
  assertEquals(why(a), "not_here");
  // A save that fails once is tried again.
  const q = await ready();
  let failed = 0;
  const shaky = ((name: string, args: never) =>
    name === "teamup_ask_answered" && !failed++
      ? Promise.reject(new Error("lock timeout"))
      : rpc(name as never, args)) as typeof rpc;
  const u = teamup({
    event: q.event,
    customer_memberships: { results: [plan(1)] },
    register: { attendance: 5200 + q.n },
  });
  assertEquals(
    why(await signUp({ rpc: shaky, token: "key", fetcher: u.fetcher }, q.user, q.practice, "field")),
    "has a spot",
  );
  assertEquals([failed, ...await q.spots()], [2, "confirmed"]);
});

Deno.test("two people after the last spot: TeamUp is asked for only one of them", opts, async () => {
  const p = await ready(), other = await player(sql, "Last" + p.n);
  await sql`insert into teamup.customers (email, name, linked_user, teamup_id)
    values (${`last${p.n}@example.test`}, 'Last Copy', ${other}, ${9000 + p.n})`;
  await sql`insert into teamup.customer_numbers (number, customer)
    select teamup_id, id from teamup.customers where linked_user = ${other}`;
  await sql`update public.practices set field_cap = 1 where id = ${p.practice}`;
  const t = teamup({
    event: p.event,
    customer_memberships: { results: [plan(1)] },
    register: (c) => ({ attendance: 9000 + Number(c.body!.customer) }),
  });
  const said = await Promise.all(
    [p.user, other].map((u) =>
      signUp({ rpc, token: "key", fetcher: t.fetcher }, u, p.practice, "field").then(why, (e) => String(e.message))
    ),
  );
  assertEquals(said.sort(), ["This one is full. Check back in case a spot opens.", "has a spot"]);
  assertEquals(t.posts().length, 1);
});

Deno.test("canceling: TeamUp first, late by this player's deadline, and kept when it's unclear", opts, async () => {
  const has = (status: string) => (p: { n: number }) => ({ id: 7000 + p.n, status, event: p.n, customer: 400 });
  const lost = () => "lost";
  for (
    const [hours, unregister, then, told, after, reason] of [
      [48, { attendance: 1, late: "False" }, lost, false, "cancelled", ""],
      [-1, { attendance: 1, late: "True" }, lost, true, "cancelled/late", ""],
      // TeamUp's own answer wins.
      [48, { attendance: 1, late: "True" }, lost, false, "cancelled/late", ""],
      // It became late after they were asked, so they're asked again.
      [-1, { attendance: 1, late: "True" }, lost, false, "confirmed", "stopped"],
      [48, "lost", has("not_registered"), false, "cancelled", ""],
      [48, "lost", () => 404, false, "cancelled", ""],
      [48, "lost", has("late_cancelled"), false, "cancelled/late", ""],
      [48, "lost", lost, false, "confirmed", "unsure"],
      [48, "lost", has("registered"), false, "confirmed", "unsure"],
      [48, "something_else", has("registered"), false, "confirmed", "still_there"],
      [48, 429, has("registered"), false, "confirmed", "busy"],
    ] as [number, Reply, (p: { n: number }) => Reply, boolean, string, string][]
  ) {
    const p = await ready();
    const made = await p.go(teamup({
      event: p.event,
      customer_memberships: { results: [plan(1)] },
      register: { attendance: 7000 + p.n },
    }));
    assert("ok" in made);
    const late_cancel_deadline = new Date(Date.now() + hours * 3_600_000).toISOString();
    const events = { results: [{ id: p.n, late_cancel_deadline }] };
    const now = has("registered")(p),
      run = (t: ReturnType<typeof teamup>, how: object) =>
        cancel({ rpc, token: "key", fetcher: t.fetcher }, p.user, made.signup_id!, how);
    const look = teamup({ events, attendance: now }), seen = await run(look, { look: true });
    assertEquals("ok" in seen && seen.late, hours < 0);
    assertEquals([look.posts().length, ...await p.spots()], [0, "confirmed"]);
    let n = 0;
    const t = teamup({ events, unregister, attendance: () => (n++ ? then(p) : now) as object });
    const a = await run(t, { late: told }), about = JSON.stringify([hours, unregister, reason]);
    assertEquals("go" in a ? a.why : a.stopped ? "stopped" : "", reason, about);
    assertEquals(await p.spots(), [after], about);
    // The signup in TeamUp says whose it is, whatever number the app has.
    assertEquals(
      t.posts().map((c) => c.body),
      reason === "stopped" ? [] : [{ customer: 400, is_late_cancel: hours < 0 }],
    );
    assertEquals(t.calls.find((c) => c.path === "events")!.query.get("active_customer"), "400");
  }
});

Deno.test("canceling stops when TeamUp can't say whose spot it is or when the deadline is", opts, async () => {
  const p = await ready();
  const made = await p.go(teamup({
    event: p.event,
    customer_memberships: { results: [plan(1)] },
    register: { attendance: 7000 + p.n },
  }));
  assert("ok" in made);
  const mine = { id: 7000 + p.n, status: "registered", event: p.n, customer: 400 };
  for (
    const answers of [
      { attendance: mine, events: { results: [{ id: p.n, late_cancel_deadline: null }] } },
      { attendance: mine, events: { results: [] } },
      { attendance: { ...mine, event: 1 } },
      { attendance: { ...mine, customer: null } },
      { attendance: "lost" },
    ] as Record<string, Reply>[]
  ) {
    const t = teamup(answers);
    assertEquals(why(await cancel({ rpc, token: "key", fetcher: t.fetcher }, p.user, made.signup_id!)), "not_ready");
    assertEquals([t.posts().length, ...await p.spots()], [0, "confirmed"]);
  }
});

Deno.test("someone who signs up in TeamUp itself can't be booked from here", opts, async () => {
  const p = await ready(), t = teamup({});
  await sql`update public.settings set teamup_behind = false`;
  const said = await p.go(t).then(() => "", (e) => String(e.message));
  assert(/has changed/.test(said), said);
  assertEquals(t.calls.length, 0);
});
