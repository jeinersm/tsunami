// Signs a player up for a practice in TeamUp, or cancels, when they do it in the app (20270107390000_teamup_behind.sql).
// A spot shows in the app only once TeamUp has said yes. When its answer is lost, TeamUp is asked what it has; if that
// fails too, nothing changes here and the next copy settles it. Guide: https://docs.goteamup.com/api-reference
import type { Rpc } from "./types.ts";

const API = "https://goteamup.com/api/v2";
type Row = Record<string, unknown>;
type Fetch = (url: string, init: RequestInit) => Promise<Response>;
type Deps = { rpc: Rpc; token: string; fetcher?: Fetch };

/** Why someone is sent to TeamUp's page instead. */
export type Why =
  | "full"
  | "pay"
  | "unknown"
  | "not_ready"
  | "busy"
  | "moved"
  | "refused"
  | "closed"
  | "tried"
  | "other_role"
  | "other_account"
  | "unsure"
  | "not_here"
  | "still_there"
  | "late";
/**
 * still: canceling left them another spot at the same practice. stopped: it became late, so they're asked again.
 * unsaved: TeamUp did it, and the next copy shows it here.
 */
export type Answer =
  | { ok: true; signup_id: string | null; late?: boolean; still?: boolean; stopped?: boolean; unsaved?: boolean }
  | { go: string; why: Why };

/** No clear answer: it may or may not have happened. */
class Unsure extends Error {}
/** TeamUp didn't do it, for a reason that has nothing to do with this player. */
class Stopped extends Error {
  constructor(code: string, public why: "busy" | "not_ready") {
    super(code);
  }
}
/** TeamUp said no. */
class Refused extends Error {
  constructor(message: string, public code: string, public status: number) {
    super(message);
  }
}
// "This membership doesn't cover it", so another one may. Any other no ends it: a pack practice is never spent because
// of a problem that has nothing to do with the membership.
const NOT_COVERED = new Set([
  "membership_not_applicable",
  "membership_usage_restricted",
  "membership_on_hold",
  "membership_pending",
  "membership_expired",
  "membership_completed",
  "membership_blocked_after_failed_payment",
  "membership_blocked_manually",
]);
// TeamUp's plans that only mark who someone is. They cover no practice.
const TAGS = new Set(["tsunami member", "tsunami waitlist"]);
// TeamUp's reasons are read before its status, which its guide doesn't give for each one.
const KNOWN = new Set([...NOT_COVERED, "event_full", "customer_invalid"]);
// The ones that say TeamUp isn't taking signups. Without one of these, no answer is an answer we can't read.
const SHUT = new Set(["registrations_closed", "registrations_not_open"]);
const MOST_TRIES = 3;
// The app gives up on a request after 90 seconds (teamup.new_ask), so no new try starts late.
const LAST_START = 45_000;

const one = (v: unknown): Row => (v && typeof v === "object" ? v as Row : {});
const int = (v: unknown) => (Number.isInteger(v) ? v as number : null);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
// A field TeamUp can send as a number or as the whole record.
const ref = (v: unknown) => int(v) ?? int(one(v).id);

async function teamup(deps: Deps, path: string, body?: Row): Promise<Row> {
  let res: Response;
  try {
    res = await (deps.fetcher ?? fetch)(`${API}/${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${deps.token}`,
        Accept: "application/json",
        "TeamUp-Request-Mode": "provider",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Unsure("no answer");
  }
  const said = one(await res.json().catch(() => null));
  if (res.ok) return said;
  // TeamUp's code says which rule it was. Its message can name a person, so it isn't kept.
  const code = /^[a-z_]{1,60}$/.test(text(said.code) ?? "") ? String(said.code) : "";
  const about = `${res.status} ${code}`.trim();
  if (res.status < 500 && KNOWN.has(code)) throw new Refused(about, code, res.status);
  if (res.status >= 500 || res.status === 408 || res.status === 409) throw new Unsure(about);
  if (res.status === 429) throw new Stopped(about, "busy");
  if (res.status === 401 || res.status === 403) throw new Stopped(about, "not_ready");
  throw new Refused(about, code, res.status);
}

// Someone can have several numbers in TeamUp, and one of them can be gone. It's left out from then on, unless it's the
// only one left.
async function each<T>(customers: number[], ask: (customer: number) => Promise<T | null>): Promise<T | null> {
  for (const customer of [...customers]) {
    try {
      const found = await ask(customer);
      if (found !== null) return found;
    } catch (e) {
      if (!(e instanceof Refused && e.code === "customer_invalid") || customers.length < 2) throw e;
      customers.splice(customers.indexOf(customer), 1);
    }
  }
  return null;
}

// The signup TeamUp has for this person at this practice, if any.
function registered(deps: Deps, event: number, customers: number[]) {
  return each(customers, async (customer) => {
    const q = new URLSearchParams({
      event: String(event),
      customer: String(customer),
      fields: "id,status,event,customer",
    });
    const found = (await teamup(deps, `attendances?${q}`)).results;
    if (!Array.isArray(found)) throw new Unsure("unreadable");
    // Checked here too, so another player's spot can never be taken for theirs.
    const same = (v: unknown, id: number) => v === undefined || ref(v) === id;
    const theirs = found.map(one).find((a) =>
      a.status === "registered" && same(a.event, event) && same(a.customer, customer)
    );
    return int(theirs?.id);
  });
}

// What they have in TeamUp that could cover that day. Memberships come before packs, whose practices run out. What a
// membership has left can be this month's while the practice is next month, so only an empty pack is left out.
async function covers(deps: Deps, customers: number[], on: string) {
  const plans = new Map<number, {
    id: number;
    customer: number;
    name: string | null;
    until: string;
    pack: boolean;
    unlimited: boolean;
  }>();
  await each(customers, async (customer) => {
    const q = new URLSearchParams({
      owned_or_shared_with_customer: String(customer),
      status: "active",
      page_size: "100",
      expand: "membership,usage_summary",
      fields: "id,name,start_date,expiration_date,usage_summary,membership.type,membership.name",
    });
    const rows = (await teamup(deps, `customer_memberships?${q}`)).results;
    if (!Array.isArray(rows)) throw new Unsure("unreadable");
    for (const m of rows.map(one)) {
      const id = int(m.id), use = one(m.usage_summary), kind = one(m.membership), type = text(kind.type);
      const name = text(m.name) ?? text(kind.name), until = text(m.expiration_date) ?? "9999";
      const pack = type !== "recurring_plan" && type !== "prepaid_plan";
      const empty = type === "pack" && use.is_unlimited !== true && (int(use.remaining_count) ?? 1) <= 0;
      const tag = [name, text(kind.name)].some((x) => TAGS.has((x ?? "").toLowerCase()));
      if (id === null || plans.has(id) || tag || empty || (text(m.start_date) ?? "") > on || until < on) continue;
      plans.set(id, { id, customer, name, until, pack, unlimited: use.is_unlimited === true });
    }
    return null;
  });
  return [...plans.values()].sort((a, b) =>
    Number(a.pack) - Number(b.pack) || Number(b.unlimited) - Number(a.unlimited) ||
    a.until.localeCompare(b.until) || a.id - b.id
  );
}

const note = (what: string, e: unknown) => console.error(what, e instanceof Error ? e.message.slice(0, 100) : "Error");

export async function signUp(deps: Deps, user: string, practice: string, role: string): Promise<Answer> {
  const start = await deps.rpc("teamup_signup_start", { p_user: user, p_practice: practice, p_role: role }) as {
    go?: string;
    why?: Why;
    ask: string;
    event: number;
    others: number[];
    customers: number[];
    maybe: number[];
    url: string;
    on: string;
    starts_at: string;
  };
  if (start.go) return { go: start.go, why: start.why ?? "not_ready" };
  const began = Date.now();
  const no = async (why: Why, tell = false): Promise<Answer> => {
    await ended(deps, start.ask, why, tell);
    return { go: start.url, why };
  };
  // TeamUp has the spot by now. If it can't be saved here, the next copy brings it.
  const yes = async (attendance: number, membership: string | null): Promise<Answer> => {
    const signup = await saved(deps, {
      p_ask: start.ask,
      p_answer: "done",
      p_attendance: attendance,
      ...(membership ? { p_membership: membership } : {}),
    });
    return typeof signup === "string" ? { ok: true, signup_id: signup } : { go: start.url, why: "not_here" };
  };
  // Why there's no spot to ask for, if there isn't. Staff can overfill a practice in TeamUp, and pass its waitlist, and
  // this asks as staff, so what TeamUp would tell this player decides, blocks and its own opening times included.
  const closed = async (customer: number, has: boolean): Promise<Why | null> => {
    const q = new URLSearchParams({
      ids: String(start.event),
      active_customer: String(customer),
      expand: "active_registration_status",
      fields: "id,status,starts_at,is_full,max_occupancy,attending_count,waiting_count,active_registration_status",
    });
    const event = await listed(deps, q, start.event);
    if (!event || event.status !== "active") return "not_ready";
    if (Date.parse(text(event.starts_at) ?? "") !== Date.parse(start.starts_at)) return "moved";
    const most = int(event.max_occupancy) || Infinity, going = int(event.attending_count);
    const waiting = int(event.waiting_count), says = one(event.active_registration_status);
    const codes = Array.isArray(says.restriction_codes) ? says.restriction_codes : [];
    if ((going === null && most !== Infinity) || waiting === null) return "not_ready";
    if (
      event.is_full === true || (going ?? 0) >= most || waiting > 0 || codes.includes("event_full") ||
      says.suggested_action === "join_waitlist"
    ) return "full";
    if (says.suggested_action === "register") return null;
    if (codes.some((x) => SHUT.has(x))) return "closed";
    // With nothing to sign up with, TeamUp has no reason to offer it, and its page is where they pay.
    if (!has) return "pay";
    // TeamUp's guide doesn't say what no answer means, so it isn't read as a no. Nothing here says who it was.
    const word = (x: unknown) => String(x).slice(0, 30);
    throw new Stopped(
      `no clear answer: ${word(says.suggested_action)}, ${word(says.current_status)}, [${codes.map(word)}]`,
      "not_ready",
    );
  };

  let plans;
  try {
    // An earlier try may have worked without an answer, and an admin can take a spot off here that TeamUp still has.
    const had = await registered(deps, start.event, start.customers);
    if (had !== null) return await yes(had, null);
    // TeamUp would give a field spot to someone who has the goalie one, and the app shows one spot for a practice.
    for (const other of start.others) {
      if (await registered(deps, other, start.customers) !== null) return await no("other_role");
    }
    // Another TeamUp account may be theirs too, until an admin has said so.
    for (const event of start.maybe.length ? [start.event, ...start.others] : []) {
      for (const customer of start.maybe) {
        const spot = await registered(deps, event, [customer]).catch((e) => {
          if (e instanceof Refused && e.code === "customer_invalid") return null;
          throw e;
        });
        if (spot !== null) return await no("other_account");
      }
    }
    plans = await covers(deps, start.customers, start.on);
  } catch (e) {
    return await no(failed("teamup-signup couldn't look", e));
  }

  // Full comes before paying: someone with no membership would join the waitlist there too.
  for (const plan of plans.length ? plans.slice(0, MOST_TRIES) : [null]) {
    try {
      const why = await closed(plan?.customer ?? start.customers[0], !!plan);
      if (why) return await no(why);
    } catch (e) {
      return await no(failed("teamup-signup couldn't look", e), e instanceof Stopped && e.why === "not_ready");
    }
    if (!plan) return await no("pay");
    if (Date.now() - began > LAST_START) return await no("busy");
    try {
      const made = await teamup(deps, `events/${start.event}/register`, {
        customer: plan.customer,
        customer_membership: plan.id,
      });
      const attendance = int(made.attendance);
      if (attendance === null) throw new Unsure("unreadable");
      return await yes(attendance, plan.name);
    } catch (e) {
      if (e instanceof Stopped) return await no(failed("teamup-signup stopped", e), e.why === "not_ready");
      if (!(e instanceof Refused || e instanceof Unsure)) throw e;
      note("teamup-signup register", e);
      // Whatever it said, what TeamUp has now decides.
      const attendance = await registered(deps, start.event, start.customers).catch(() => undefined);
      if (typeof attendance === "number") return await yes(attendance, plan.name);
      if (e instanceof Unsure || attendance === undefined) return await no("unsure");
      if (e.code === "event_full") return await no("full");
      if (!NOT_COVERED.has(e.code)) return await no("refused", true);
    }
  }
  return await no(plans.length > MOST_TRIES ? "tried" : "pay");
}

// One practice from TeamUp's list, which is where it answers for a particular player.
async function listed(deps: Deps, q: URLSearchParams, id: number) {
  const rows = (await teamup(deps, `events?${q}`)).results;
  if (!Array.isArray(rows)) throw new Unsure("unreadable");
  return rows.map(one).find((x) => int(x.id) === id);
}

// Nothing was asked for yet, so nothing has changed.
function failed(what: string, e: unknown): Why {
  note(what, e);
  return e instanceof Stopped ? e.why : e instanceof Refused ? "refused" : "not_ready";
}

// Saving what TeamUp did is worth a few tries: until it's saved, the app and TeamUp disagree. null: there's no spot
// here. undefined: it couldn't be saved.
async function saved(deps: Deps, args: Row): Promise<string | null | undefined> {
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => setTimeout(r, i * 400));
    try {
      return await deps.rpc("teamup_ask_answered", args as never) as string | null;
    } catch (e) {
      note("teamup-signup couldn't save", e);
    }
  }
}

// No spot came of it. If this can't be saved either, the request lets go by itself after a minute and a half.
const ended = (deps: Deps, ask: string, why: Why, tell: boolean) =>
  saved(deps, {
    p_ask: ask,
    p_answer: why === "unsure" ? "unsure" : "no",
    p_why: why,
    ...(tell ? { p_tell: true } : {}),
  });

/**
 * look: only say whether canceling now is late, and change nothing. late: what they were told, so one that has become
 * late since is asked about again.
 */
export async function cancel(
  deps: Deps,
  user: string,
  signup: string,
  { look = false, late: told = false } = {},
): Promise<Answer> {
  const start = await deps.rpc("teamup_cancel_start", { p_user: user, p_signup: signup, p_look: look }) as {
    go?: string;
    why?: Why;
    ask?: string;
    event: number;
    attendance: number;
    url: string;
  };
  if (start.go) return { go: start.go, why: start.why ?? "not_ready" };
  const no = async (why: Why, tell = false): Promise<Answer> => {
    if (start.ask) await ended(deps, start.ask, why, tell);
    return { go: start.url, why };
  };
  const done = async (late: boolean): Promise<Answer> => {
    // Two people can't hold one number, so what TeamUp says about this signup is about this player.
    const left = await saved(deps, { p_ask: start.ask, p_answer: "done", p_late: late });
    return {
      ok: true,
      signup_id: signup,
      late,
      ...(left === undefined ? { unsaved: true } : left ? { still: true } : {}),
    };
  };
  // The signup itself says whose it is there. Two TeamUp records can be one person here, and canceling for the other
  // one would change nothing.
  const read = async () => {
    try {
      const a = await teamup(deps, `attendances/${start.attendance}?fields=id,status,event,customer`);
      const status = text(a.status), customer = ref(a.customer);
      if (!status || ref(a.event) !== start.event) throw new Unsure("unreadable");
      return { status, customer };
    } catch (e) {
      // Only when TeamUp itself says so: a page that isn't there can answer 404 too.
      if (e instanceof Refused && e.status === 404 && e.code) return { status: "not_registered", customer: null };
      throw e;
    }
  };
  const gone = (status: string) => status === "not_registered" || status === "late_cancelled";

  let late: boolean, customer: number;
  try {
    const has = await read();
    if (gone(has.status)) {
      const was = has.status === "late_cancelled";
      return look ? { ok: true, signup_id: signup, late: was } : await done(was);
    }
    if (has.status !== "registered" || has.customer === null) return await no("not_ready");
    customer = has.customer;
    // The deadline can depend on who it is, so TeamUp is asked about this player.
    const q = new URLSearchParams({
      ids: String(start.event),
      active_customer: String(customer),
      fields: "id,late_cancel_deadline",
    });
    const event = await listed(deps, q, start.event);
    const deadline = Date.parse(text(event?.late_cancel_deadline) ?? "");
    if (Number.isNaN(deadline)) throw new Unsure("no deadline");
    late = Date.now() > deadline;
  } catch (e) {
    return await no(failed("teamup-signup couldn't look", e));
  }
  if (look) return { ok: true, signup_id: signup, late };
  if (late && !told) {
    await ended(deps, start.ask!, "late", false);
    return { ok: true, signup_id: signup, late, stopped: true };
  }
  try {
    const said = await teamup(deps, `events/${start.event}/unregister`, { customer, is_late_cancel: late });
    // Anything else isn't TeamUp saying that this signup is canceled.
    if (int(said.attendance) !== start.attendance) throw new Unsure("unreadable");
    const theirs = String(said.late).toLowerCase();
    return await done(theirs === "true" || (theirs !== "false" && late));
  } catch (e) {
    note("teamup-signup cancel", e);
    // Lost on the way, or already canceled there: what TeamUp has now decides.
    const has = await read().catch(() => null);
    if (has && gone(has.status)) return await done(has.status === "late_cancelled");
    if (!has || e instanceof Unsure) return await no("unsure");
    return await no(e instanceof Stopped ? e.why : "still_there", !(e instanceof Stopped && e.why === "busy"));
  }
}
