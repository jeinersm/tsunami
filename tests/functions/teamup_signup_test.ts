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
// An answer with a status of its own: a code from TeamUp, or a page that isn't TeamUp's answer at all.
const said = (status: number, body: object | string) =>
  typeof body === "string" ? new Response(body, { status }) : Response.json(body, { status });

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
    if (r instanceof Response) return Promise.resolve(r.clone());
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
const OPEN = {
  status: "active",
  is_full: false,
  max_occupancy: 20,
  attending_count: 3,
  waiting_count: 0,
  active_registration_status: { suggested_action: "register", restriction_codes: [] },
};
const says = (suggested_action: string | null, ...restriction_codes: string[]) => ({
  active_registration_status: { suggested_action, restriction_codes },
});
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
  const one = { ...OPEN, id: n, starts_at: starts.toISOString() };
  const event = { results: [one] };
  const but = (more: object) => ({ results: [{ ...one, ...more }] });
  const go = (t: ReturnType<typeof teamup>) =>
    signUp({ rpc, token: "key", fetcher: t.fetcher }, user, practice, "field");
  const spots = async () =>
    (await sql`select status, late_cancel from public.signups where user_id = ${user} order by created_at`)
      .map((r) => r.status + (r.late_cancel ? "/late" : ""));
  return { user, practice, n, event, but, go, spots, url: "https://goteamup.com/p/1/e/" + n };
}
const why = (a: Answer) => ("go" in a ? a.why : "has a spot");

Deno.test("a membership in TeamUp covers it: booked there, then shown here", opts, async () => {
  const p = await ready();
  const t = teamup({
    events: p.event,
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
    "events",
    `events/${p.n}/register`,
  ]);
  assertEquals(asked.query.get("expand"), "membership,usage_summary");
  const event = t.calls.find((c) => c.path === "events")!.query;
  assertEquals([event.get("active_customer"), event.get("expand")], [
    String(900 + p.n),
    "active_registration_status",
  ]);
});

Deno.test("which membership: one that renews before a pack, and never a tag or an empty pack", opts, async () => {
  const p = await ready(), none = { usage_summary: { is_unlimited: false, remaining_count: 0 } };
  const named = (name: string) => ({ name, membership: { id: 1, type: "recurring_plan", name } });
  const t = teamup({
    events: p.event,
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
      // With nothing to sign up with, TeamUp can say anything but "register".
      [{ customer_memberships: { results: [] } }, says(null), "pay", 0],
      [{ customer_memberships: { results: [] } }, says("purchase_membership", "membership_required"), "pay", 0],
      [{ customer_memberships: { results: [] } }, says(null, "registrations_not_open"), "closed", 0],
      [{ customer_memberships: { results: [] } }, { starts_at: new Date().toISOString() }, "moved", 0],
      [has, { attending_count: 20 }, "full", 0],
      [has, { is_full: true }, "full", 0],
      // Someone on TeamUp's waitlist is next for a spot that just opened.
      [has, { attending_count: 19, waiting_count: 3 }, "full", 0],
      [has, { status: "cancelled" }, "not_ready", 0],
      [has, { starts_at: new Date().toISOString() }, "moved", 0],
      [has, { starts_at: null }, "moved", 0],
      [has, { waiting_count: null }, "not_ready", 0],
      // What TeamUp would tell this player: blocked, too soon, or only the waitlist.
      [has, says(null, "registrations_not_open"), "closed", 0],
      [has, says(null, "registrations_closed"), "closed", 0],
      // No answer isn't a no.
      [has, says(null), "not_ready", 0],
      [has, says("sign_in"), "not_ready", 0],
      [has, { active_registration_status: {} }, "not_ready", 0],
      [has, { active_registration_status: null }, "not_ready", 0],
      [has, says("join_waitlist"), "full", 0],
      [has, says(null, "event_full"), "full", 0],
      [has, { active_registration_status: undefined }, "not_ready", 0],
      [{ ...has, events: "lost" }, null, "not_ready", 0],
      [{ ...has, events: 403 }, null, "not_ready", 0],
      [{ ...has, events: 429 }, null, "busy", 0],
      [{ ...has, events: { results: [] } }, null, "not_ready", 0],
      [{ customer_memberships: 429 }, {}, "busy", 0],
      [{ ...has, attendances: "lost" }, {}, "not_ready", 0],
      // Only "this membership doesn't cover it" goes on to the pack.
      [{ ...has, register: "membership_not_applicable" }, {}, "pay", 2],
      [{ ...has, register: "event_full" }, {}, "full", 1],
      // Whatever status comes with it.
      [{ ...has, register: said(409, { code: "membership_usage_restricted" }) }, {}, "pay", 2],
      [{ ...has, register: said(403, { code: "membership_on_hold" }) }, {}, "pay", 2],
      [{ ...has, register: said(409, { code: "event_full" }) }, {}, "full", 1],
      [{ ...has, register: "something_else" }, {}, "refused", 1],
      [{ ...has, register: 429 }, {}, "busy", 1],
      [{ ...has, register: 401 }, {}, "not_ready", 1],
      [{ ...has, register: 409 }, {}, "unsure", 1],
    ] as [Record<string, Reply>, object | null, string, number][]
  ) {
    const p = await ready(), t = teamup({ ...(event ? { events: p.but(event) } : {}), ...answers });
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
    events: p.event,
    customer_memberships: { results: [plan(1, UNLIMITED), plan(2)] },
    register: (c) => (c.body!.customer_membership === 1 ? "membership_on_hold" : { attendance: 5002 }),
  });
  assertEquals(why(await p.go(t)), "has a spot");
  assertEquals(t.posts().map((c) => c.body!.customer_membership), [1, 2]);
  const many = await ready();
  const no = teamup({
    events: many.event,
    customer_memberships: { results: [1, 2, 3, 4, 5].map((x) => plan(x)) },
    register: "membership_on_hold",
  });
  // Two weren't tried, so they aren't told that they have nothing.
  assertEquals(why(await many.go(no)), "tried");
  assertEquals(no.posts().length, 3);
});

Deno.test("an answer that got lost: TeamUp is asked what it has, and it isn't booked twice", opts, async () => {
  for (const register of ["lost", 502] as Reply[]) {
    const base = { customer_memberships: { results: [plan(1), plan(2)] }, register };
    const had = await ready();
    let asked = 0;
    const yes = teamup({
      ...base,
      events: had.event,
      attendances: () => ({ results: asked++ ? [{ id: 6000 + had.n, status: "registered" }] : [] }),
    });
    assertEquals(why(await had.go(yes)), "has a spot");
    assertEquals(await had.spots(), ["confirmed"]);
    assertEquals(yes.posts().length, 1);
    for (const later of [{ results: [] }, "lost"] as Reply[]) {
      const not = await ready();
      let n = 0;
      const t = teamup({ ...base, events: not.event, attendances: () => (n++ ? later : { results: [] }) as object });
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
    events: p.event,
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
      events: p.event,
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
    events: p.event,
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
    events: q.event,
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
    events: p.event,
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
      [48, { late: "False" }, lost, false, "cancelled", ""],
      [-1, { late: "True" }, lost, true, "cancelled/late", ""],
      // TeamUp's own answer wins.
      [48, { late: "True" }, lost, false, "cancelled/late", ""],
      // It became late after they were asked, so they're asked again.
      [-1, { late: "True" }, lost, false, "confirmed", "stopped"],
      // A yes that isn't about this signup isn't one, and neither is a page that isn't TeamUp's answer.
      [48, { attendance: 1, late: "False" }, has("registered"), false, "confirmed", "unsure"],
      [48, { attendance: 1, late: "False" }, has("not_registered"), false, "cancelled", ""],
      [48, said(200, "<html>"), has("registered"), false, "confirmed", "unsure"],
      [48, "lost", () => said(404, "<html>"), false, "confirmed", "unsure"],
      [48, "lost", has("not_registered"), false, "cancelled", ""],
      [48, "lost", () => said(404, { code: "not_found" }), false, "cancelled", ""],
      [48, "lost", has("late_cancelled"), false, "cancelled/late", ""],
      [48, "lost", lost, false, "confirmed", "unsure"],
      [48, "lost", has("registered"), false, "confirmed", "unsure"],
      [48, "something_else", has("registered"), false, "confirmed", "still_there"],
      [48, 429, has("registered"), false, "confirmed", "busy"],
    ] as [number, Reply, (p: { n: number }) => Reply, boolean, string, string][]
  ) {
    const p = await ready();
    const made = await p.go(teamup({
      events: p.event,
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
    const own = typeof unregister === "object" && !(unregister instanceof Response)
      ? { attendance: 7000 + p.n, ...unregister }
      : unregister;
    const t = teamup({ events, unregister: own, attendance: () => (n++ ? then(p) : now) as object });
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
    events: p.event,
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
      // No page there, which isn't TeamUp saying that the signup is gone.
      { attendance: said(404, "<html>") },
    ] as Record<string, Reply>[]
  ) {
    const t = teamup(answers);
    const a = why(await cancel({ rpc, token: "key", fetcher: t.fetcher }, p.user, made.signup_id!));
    assert(["not_ready", "refused"].includes(a), a);
    assertEquals([t.posts().length, ...await p.spots()], [0, "confirmed"]);
  }
});

Deno.test("the goalie spot there and a field spot here: nobody gets both", opts, async () => {
  const p = await ready(), goalie = 40_000 + p.n;
  await sql`insert into teamup.events (id, class_type, starts_at, ends_at, url, role, practice_id)
    select ${goalie}, 'Practice (Goalie)', starts_at, ends_at, url, 'goalie', practice_id
    from teamup.events where id = ${p.n}`;
  const t = teamup({
    events: p.event,
    customer_memberships: { results: [plan(1)] },
    attendances: (c) => ({
      results: c.query.get("event") === String(goalie)
        ? [{ id: 1, status: "registered", event: goalie, customer: 900 + p.n }]
        : [],
    }),
  });
  assertEquals(why(await p.go(t)), "other_role");
  assertEquals([t.posts().length, ...await p.spots()], [0]);
});

Deno.test("an answer that can't be saved doesn't keep them out for good", opts, async () => {
  const p = await ready();
  const dead = ((name: string, args: never) =>
    name === "teamup_ask_answered"
      ? Promise.reject(new Error("lock timeout"))
      : rpc(name as never, args)) as typeof rpc;
  const t = teamup({ events: p.event, customer_memberships: { results: [] } });
  // They still hear why, and the request stays open.
  assertEquals(why(await signUp({ rpc: dead, token: "key", fetcher: t.fetcher }, p.user, p.practice, "field")), "pay");
  const age = (s: number) =>
    sql`update teamup.asks set asked_at = now() - make_interval(secs => ${s}) where user_id = ${p.user}`;
  const again = () =>
    p.go(t).then(why, (e) => String(e.message));
  await age(120);
  await sql`update teamup.copy set read_from = now() - interval '5 minutes'`;
  // However often they try, it's a later copy that lets them in.
  for (let i = 0; i < 2; i++) assert(/still checking/.test(await again()));
  await sql`update teamup.copy set read_from = now() - interval '20 seconds'`;
  assertEquals(await again(), "pay");
});

Deno.test("two practices at once: one waits for the other", opts, async () => {
  const p = await ready(), q = await ready();
  await sql`insert into teamup.asks (user_id, practice_id, event_id, customer, wants)
    values (${p.user}, ${q.practice}, ${q.n}, 1, 'in')`;
  const t = teamup({ events: p.event });
  const said = await p.go(t).then(why, (e) => String(e.message));
  assert(/about another practice/.test(said), said);
  assertEquals(t.calls.length, 0);
});

Deno.test("admins hear when TeamUp refuses, once an hour, and not when a practice is full", opts, async () => {
  const alerts = async () =>
    (await sql`select count(*)::int as n from public.email_outbox where subject like 'TeamUp refused%'`)[0].n;
  await sql`update public.profiles set role = 'admin' where id = ${(await ready()).user}`;
  await sql`update teamup.asks set told_at = null`;
  await sql`delete from public.email_outbox`;
  const was = await alerts();
  for (const [register, n] of [["event_full", 0], [401, 1], ["something_else", 1]] as [Reply, number][]) {
    const p = await ready();
    await p.go(teamup({ events: p.event, customer_memberships: { results: [plan(1)] }, register }));
    assertEquals(await alerts() - was, n);
  }
  // Also when TeamUp doesn't say if they can sign up.
  await sql`update teamup.asks set told_at = null`;
  const p = await ready();
  await p.go(teamup({ events: p.but(says(null)), customer_memberships: { results: [plan(1)] } }));
  assertEquals(await alerts() - was, 2);
});

Deno.test("one of their TeamUp numbers is gone: the other one is used", opts, async () => {
  const p = await ready(), old = 90_000 + p.n, gone = said(403, { code: "customer_invalid" });
  await sql`insert into teamup.customer_numbers (number, customer)
    select ${old}, id from teamup.customers where linked_user = ${p.user}`;
  await sql`update teamup.customers set teamup_id = ${old} where linked_user = ${p.user}`;
  const only = (found: object) => (c: Call) =>
    [c.query.get("customer"), c.query.get("owned_or_shared_with_customer")].includes(String(old)) ? gone : found;
  const t = teamup({
    attendances: only({ results: [] }),
    customer_memberships: only({ results: [plan(1)] }),
    events: p.event,
    register: { attendance: 5600 + p.n },
  });
  assertEquals(why(await p.go(t)), "has a spot");
  assertEquals(t.posts()[0].body!.customer, 900 + p.n);
  // With none left, nothing is asked for.
  const q = await ready(), none = teamup({ attendances: gone, events: q.event });
  assertEquals(why(await q.go(none)), "refused");
  assertEquals(none.posts().length, 0);
});

Deno.test("a TeamUp account that may be theirs has the spot: it isn't booked twice", opts, async () => {
  const p = await ready(), other = 80_000 + p.n;
  await sql`with o as (insert into teamup.customers (email, name, teamup_id)
      values (${`other${p.n}@example.test`}, 'Casey Copy', ${other}) returning id),
    n as (insert into teamup.customer_numbers (number, customer) select ${other}, id from o)
    insert into teamup.dupe_hints (a, b, reason) select least(o.id, c.id), greatest(o.id, c.id), 'name'
      from o, teamup.customers c where c.linked_user = ${p.user}`;
  const t = teamup({
    attendances: (c: Call) => ({
      results: c.query.get("customer") === String(other) ? [{ id: 5700, status: "registered" }] : [],
    }),
    customer_memberships: { results: [plan(1)] },
    events: p.event,
  });
  assertEquals(why(await p.go(t)), "other_account");
  assertEquals([t.posts().length, ...await p.spots()], [0]);
});

Deno.test("someone who signs up in TeamUp itself can't be booked from here", opts, async () => {
  const p = await ready(), t = teamup({});
  await sql`update public.settings set teamup_behind = false`;
  const said = await p.go(t).then(() => "", (e) => String(e.message));
  assert(/has changed/.test(said), said);
  assertEquals(t.calls.length, 0);
});
