// Reads Tsunami's practices and signups from TeamUp for the copy (20270107270000_teamup_copy.sql). It only ever sends
// GET requests. TeamUp's guide: https://docs.goteamup.com/api-reference/introduction
import type { Rpc } from "./types.ts";

const API = "https://goteamup.com/api/v2";

type Row = Record<string, unknown>;
type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** What went wrong, in words an admin reads in Setup. */
export class TeamupProblem extends Error {}

const CHANGED = "TeamUp's list changed while it was being read.";

const one = (v: unknown): Row => (v && typeof v === "object" ? v as Row : {});
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const int = (v: unknown) => (Number.isInteger(v) ? v as number : null);
const idOf = (v: unknown) => int(v) ?? int(one(v).id);

// Every page of a list. TeamUp says how many there are, so a page that went missing is noticed.
async function list(path: string, query: Record<string, string>, token: string, fetcher: Fetch): Promise<Row[]> {
  const found = new Map<number, Row>();
  let count: number | null = null;
  for (let page = 1; page <= 50; page++) {
    const url = `${API}/${path}?${new URLSearchParams({ ...query, page: String(page) })}`;
    const res = await fetcher(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "TeamUp-Request-Mode": "provider" },
      signal: AbortSignal.timeout(15_000),
    }).catch(() => {
      throw new TeamupProblem("TeamUp didn't answer.");
    });
    if (res.status === 401 || res.status === 403) {
      await res.body?.cancel();
      throw new TeamupProblem("TeamUp refused the key. It may have ended, or been removed in TeamUp.");
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new TeamupProblem(
        res.status === 429
          ? "TeamUp asked us to slow down."
          : res.status >= 500
          ? `TeamUp is having trouble (${res.status}).`
          : `TeamUp turned down the request (${res.status}). Tell whoever looks after this app.`,
      );
    }
    const body = one(await res.json().catch(() => null));
    if (!Array.isArray(body.results) || int(body.count) === null) {
      throw new TeamupProblem("TeamUp's answer could not be read.");
    }
    // Somebody left or joined between two pages, so a page can have skipped somebody else. The next try settles it.
    if (count !== null && count !== body.count) throw new TeamupProblem(CHANGED);
    count = body.count as number;
    for (const row of body.results.map(one)) {
      const id = int(row.id);
      if (id === null) throw new TeamupProblem("TeamUp's answer could not be read.");
      found.set(id, row);
    }
    if (!body.next) break;
  }
  if (found.size !== count) throw new TeamupProblem(CHANGED);
  return [...found.values()];
}

const event = (e: Row) => {
  const id = int(e.id), starts_at = text(e.starts_at), ends_at = text(e.ends_at);
  if (id === null || !starts_at || !ends_at) throw new TeamupProblem("TeamUp's answer could not be read.");
  return {
    id,
    // The class, such as "Practice (Goalie)", is what the reports call it. An event can have a name of its own.
    class_type: text(one(e.offering_type).name) ?? text(e.name) ?? "",
    starts_at,
    ends_at,
    venue: text(one(e.venue).name),
    cancelled: e.status === "cancelled",
    max_spots: int(e.max_occupancy),
    taken: int(e.attending_count),
    waiting: int(e.waiting_count),
    url: text(e.customer_url),
  };
};

// TeamUp's words for how a signup stands, as its reports spell them, which is what the app stores.
const STATUS: Record<string, string> = {
  registered: "registered",
  attended: "attended",
  no_show: "no show",
  late_cancelled: "late cancelled",
};

function attendance(a: Row) {
  const customer = one(a.customer), spot = one(a.waitlist_spot);
  const waiting = a.status === "not_registered" && ["on_waitlist", "spot_reserved"].includes(String(spot.status));
  const status = waiting ? "waitlisted" : STATUS[String(a.status)];
  if (!status) {
    if (a.status === "not_registered") return null;
    // Left out, it would look like a cancellation.
    throw new TeamupProblem("TeamUp has a new word for how a signup stands. Tell whoever looks after this app.");
  }
  const id = int(a.id), ev = idOf(a.event);
  if (id === null || ev === null || (a.customer != null && int(customer.id) === null)) {
    throw new TeamupProblem("TeamUp's answer could not be read.");
  }
  return {
    id,
    event: ev,
    customer: int(customer.id),
    email: text(customer.email),
    name: [text(customer.first_name), text(customer.last_name)].filter(Boolean).join(" ") || null,
    status,
    membership: text(one(a.customer_membership).name),
    source: text(one(a.booking_source).name),
    place: waiting ? int(spot.position) : null,
  };
}

export async function readTeamup(from: string, to: string, token: string, fetcher: Fetch = fetch) {
  const events = await list(
    "events",
    {
      starts_at_gte: from,
      starts_at_lte: to,
      status: "active,cancelled",
      sort: "start",
      page_size: "100", // the most it allows
      expand: "venue,offering_type",
      fields: "id,name,starts_at,ends_at,status,max_occupancy,attending_count,waiting_count,customer_url,venue.name," +
        "offering_type.name",
    },
    token,
    fetcher,
  );
  const attendances = await list(
    "attendances",
    {
      event_starts_at_gte: from,
      event_starts_at_lte: to,
      // Everyone at a practice has the same start, and pages need an order that never ties.
      sort: "event_starts_at,customer.created_at",
      page_size: "100",
      expand: "customer,customer_membership,waitlist_spot,waitlist_spot.position",
      fields: "id,event,status,customer.id,customer.email,customer.first_name,customer.last_name," +
        "customer_membership.name,booking_source,waitlist_spot.status,waitlist_spot.position",
    },
    token,
    fetcher,
  );
  return { events: events.map(event), attendances: attendances.map(attendance).filter((a) => a !== null) };
}

/** One copy, or the trial an admin asked for, which the database counts and doesn't save: null when it's off, or one just ran or is still going. A failure is saved for Setup, and the next try is in 2 minutes. */
export async function copyTeamup(deps: { rpc: Rpc; token: string; fetcher?: Fetch }) {
  const span = await deps.rpc("teamup_copy_begin", {}) as { run: string; from: string; to: string } | null;
  if (!span) return null;
  try {
    if (!deps.token) throw new TeamupProblem("The key for TeamUp isn't saved in Supabase (TEAMUP_API_TOKEN).");
    const { events, attendances } = await readTeamup(span.from, span.to, deps.token, deps.fetcher);
    return await deps.rpc("teamup_copy_apply", {
      p_run: span.run,
      p_from: span.from,
      p_to: span.to,
      p_events: events,
      p_attendances: attendances,
    });
  } catch (e) {
    // P0001 is a rule the database raised, with a message for people. Anything else stays in the log.
    const told = e instanceof TeamupProblem || (e as { code?: string }).code === "P0001";
    const why = told ? (e as Error).message.replace(/^teamup_copy_apply: /, "") : "Something went wrong here.";
    await deps.rpc("teamup_copy_failed", { p_run: span.run, p_why: why });
    throw e;
  }
}
