// The copy from TeamUp (supabase/functions/_shared/teamup_copy.ts) against a real local Postgres with all migrations.
// TeamUp is a made-up one that answers in the shape its guide describes. Run: deno task test:functions
import { assert, assertEquals, assertRejects, assertStringIncludes } from "jsr:@std/assert@1";
import { copyTeamup } from "../../supabase/functions/_shared/teamup_copy.ts";
import { freshDatabase, player, rpcFor, type Sql } from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_teamup_copy");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };
const starts = new Date(Date.now() + 5 * 86_400_000);
const ends = new Date(starts.getTime() + 5_400_000);

const event = (id: number, more = {}) => ({
  id,
  name: "Practice",
  starts_at: starts.toISOString(),
  ends_at: ends.toISOString(),
  status: "active",
  max_occupancy: 20,
  attending_count: 1,
  waiting_count: 0,
  customer_url: `https://goteamup.com/p/1/e/${id}`,
  venue: { name: "MLK Pool" },
  offering_type: { name: "Practice" },
  ...more,
});
const attendance = (id: number, email: string, more = {}) => ({
  id,
  event: 1,
  status: "registered",
  customer: { id: 900 + id, email, first_name: "Casey", last_name: "Copy" },
  customer_membership: null,
  booking_source: null,
  ...more,
});

// Two to a page, so reading every page is tested.
function teamup(events: unknown[], attendances: unknown[], change: (url: URL, body: object) => object | Response) {
  const asked: { url: URL; init: RequestInit }[] = [];
  const fetcher = (href: string, init: RequestInit) => {
    const url = new URL(href), rows = url.pathname.endsWith("/events") ? events : attendances;
    asked.push({ url, init });
    const page = Number(url.searchParams.get("page")), results = rows.slice(page * 2 - 2, page * 2);
    const body = change(url, { count: rows.length, next: page * 2 < rows.length ? "more" : null, results });
    return Promise.resolve(body instanceof Response ? body : Response.json(body));
  };
  return { asked, fetcher };
}
const same = (_: URL, body: object) => body;
const again = () => sql`update teamup.copy set tried_at = null`;
const failure = async () => (await sql`select failure from teamup.copy`)[0].failure as string;

Deno.test("off: TeamUp isn't asked for anything", opts, async () => {
  const t = teamup([], [], same);
  assertEquals(await copyTeamup({ rpc, token: "key", fetcher: t.fetcher }), null);
  assertEquals(t.asked.length, 0);
});

Deno.test("on: every page is read, only with GET, and a player's TeamUp signup becomes their spot", opts, async () => {
  const id = await player(sql, "Casey");
  const [{ email }] = await sql`select email from auth.users where id = ${id}`;
  await sql`update auth.users set email_confirmed_at = now() where id = ${id}`;
  await sql`insert into teamup.customers (email, name, linked_user) values (${email}, 'Casey Copy', ${id})`;
  await sql`insert into public.practices (title, starts_at, ends_at) values ('MLK Pool', ${starts}, ${ends})`;
  await sql`update teamup.copy set on_at = now()`;
  const t = teamup([
    event(1),
    event(2, { offering_type: { name: "Practice (Goalie)" } }),
    event(3, { status: "cancelled" }),
  ], [
    attendance(1, email),
    attendance(2, "b@example.test"),
    attendance(3, "c@example.test", {
      event: { id: 2 },
      status: "not_registered",
      waitlist_spot: { status: "on_waitlist", position: 4 },
    }),
    attendance(4, "d@example.test", { status: "not_registered" }),
    attendance(5, "e@example.test", { status: "late_cancelled" }),
  ], same);
  await copyTeamup({ rpc, token: "key", fetcher: t.fetcher });
  assertEquals(t.asked.length, 5);
  for (const { url, init } of t.asked) {
    assertEquals(init.method ?? "GET", "GET");
    assertEquals(url.origin, "https://goteamup.com");
    assertEquals(new Headers(init.headers).get("authorization"), "Bearer key");
    assert(!url.href.includes("key"), "the key stays out of the address");
    assert(Number(url.searchParams.get("page_size")) <= 100, "TeamUp allows 100 to a page");
    if (url.pathname.endsWith("/attendances")) {
      assertStringIncludes(url.searchParams.get("expand")!, "waitlist_spot");
      assertStringIncludes(url.searchParams.get("sort")!, ",", "a practice's signups all start together");
    }
  }
  assertEquals(
    (await sql`select status, from_teamup from public.signups where user_id = ${id}`).map((r) => ({ ...r })),
    [
      { status: "confirmed", from_teamup: true },
    ],
  );
  assertEquals((await sql`select status from teamup.attendances order by teamup_id`).map((r) => r.status), [
    "registered",
    "registered",
    "late cancelled",
  ]);
  assertEquals((await sql`select place from teamup.waits`).map((r) => r.place), [4]);
});

Deno.test("an answer that can't be trusted changes nothing and says why in Setup", opts, async () => {
  const good = [event(1), event(2)], who = [attendance(1, "b@example.test"), attendance(2, "c@example.test")];
  const before = await sql`select teamup_id, status from teamup.attendances order by 1`;
  for (
    const [change, why] of [
      [() => new Response("no", { status: 401 }), "refused the key"],
      [() => new Response("no", { status: 429 }), "slow down"],
      [() => new Response("no", { status: 500 }), "having trouble (500)"],
      [() => new Response("no", { status: 400 }), "turned down the request (400)"],
      [
        (u: URL, b: { results?: object[] }) =>
          u.pathname.endsWith("/events") ? b : { ...b, results: b.results!.map((r) => ({ ...r, status: "paused" })) },
        "a new word",
      ],
      [() => new Response("<html>"), "could not be read"],
      [(_: URL, b: object) => ({ ...b, count: 9 }), "changed while"],
      // Someone left between two pages, so a page skipped somebody else, and the last count matches what was found.
      [
        (u: URL, b: { results?: object[] }) =>
          u.pathname.endsWith("/events")
            ? b
            : u.searchParams.get("page") === "1"
            ? { count: 2, next: "more", results: b.results!.slice(0, 1) }
            : { count: 1, next: null, results: [] },
        "changed while",
      ],
      [
        (u: URL, b: object) => u.pathname.endsWith("/events") ? { count: 0, next: null, results: [] } : b,
        "listed no practices",
      ],
    ] as [(u: URL, b: object) => object | Response, string][]
  ) {
    await again();
    await assertRejects(() => copyTeamup({ rpc, token: "key", fetcher: teamup(good, who, change).fetcher }));
    assertStringIncludes(await failure(), why);
  }
  await again();
  await assertRejects(() => copyTeamup({ rpc, token: "", fetcher: teamup(good, who, same).fetcher }));
  assertStringIncludes(await failure(), "isn't saved in Supabase");
  assertEquals([...await sql`select teamup_id, status from teamup.attendances order by 1`], [...before]);
});

Deno.test("an answer that arrives after a newer copy began, or after it was stopped, is dropped", opts, async () => {
  const before = await sql`select teamup_id, status from teamup.attendances order by 1`;
  for (const change of [() => sql`update teamup.copy set tried_at = clock_timestamp()`, () => again()]) {
    await again();
    const t = teamup([event(1)], [attendance(77, "late@example.test")], same);
    const slow = async (url: string, init: RequestInit) => {
      if (url.includes("/attendances")) await change();
      return t.fetcher(url, init);
    };
    assertEquals(await copyTeamup({ rpc, token: "key", fetcher: slow }), null);
  }
  assertEquals([...await sql`select teamup_id, status from teamup.attendances order by 1`], [...before]);
});
