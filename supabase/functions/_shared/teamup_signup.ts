// Signs a player up for a practice in TeamUp, or cancels, when they do it in the app (20270107350000_teamup_behind.sql).
// A spot shows in the app only once TeamUp has said yes. When its answer is lost, TeamUp is asked what it has; if that
// fails too, nothing changes here and the next copy settles it. Guide: https://docs.goteamup.com/api-reference
import type { Rpc } from "./types.ts";

const API = "https://goteamup.com/api/v2";
type Row = Record<string, unknown>;
type Fetch = (url: string, init: RequestInit) => Promise<Response>;
type Deps = { rpc: Rpc; token: string; fetcher?: Fetch };

/** Why someone is sent to TeamUp's page instead. */
export type Why = "full" | "pay" | "unknown" | "not_ready" | "refused" | "unsure";
export type Answer = { ok: true; signup_id: string | null; late?: boolean } | { go: string; why: Why };

/** No clear answer: it may or may not have happened. */
class Unsure extends Error {}
/** TeamUp said no. */
class Refused extends Error {}

const one = (v: unknown): Row => (v && typeof v === "object" ? v as Row : {});
const int = (v: unknown) => (Number.isInteger(v) ? v as number : null);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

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
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new Unsure("no answer");
  }
  const said = one(await res.json().catch(() => null));
  if (res.ok) return said;
  // TeamUp's code says which rule it was. Its message can name a person, so it isn't kept.
  const code = `${res.status} ${/^[a-z_]{1,60}$/.test(String(said.code)) ? said.code : ""}`.trim();
  throw res.status >= 500 ? new Unsure(code) : new Refused(code);
}

// The signup TeamUp has for this person at this practice, if any.
async function registered(deps: Deps, event: number, customer: number) {
  const q = new URLSearchParams({
    event: String(event),
    customer: String(customer),
    fields: "id,status,event,customer",
  });
  const found = (await teamup(deps, `attendances?${q}`)).results;
  if (!Array.isArray(found)) throw new Unsure("unreadable");
  // Checked here too, so another player's spot can never be taken for theirs.
  const same = (v: unknown, id: number) => v === undefined || (int(v) ?? int(one(v).id)) === id;
  const theirs = found.map(one).find((a) =>
    a.status === "registered" && same(a.event, event) && same(a.customer, customer)
  );
  return int(theirs?.id);
}

// What they have in TeamUp that could cover that day: unlimited first, then whatever ends soonest.
async function covers(deps: Deps, customer: number, on: string) {
  const q = new URLSearchParams({
    customer: String(customer),
    status: "active",
    page_size: "50",
    fields: "id,name,start_date,expiration_date,usage_summary",
  });
  const rows = (await teamup(deps, `customer_memberships?${q}`)).results;
  if (!Array.isArray(rows)) throw new Unsure("unreadable");
  return rows.map(one).map((m) => {
    const use = one(m.usage_summary);
    return {
      id: int(m.id),
      name: text(m.name),
      from: text(m.start_date) ?? "",
      until: text(m.expiration_date) ?? "9999",
      unlimited: use.is_unlimited === true,
      left: int(use.remaining_count),
    };
  }).filter((m) => m.id !== null && m.from <= on && m.until >= on && (m.unlimited || m.left === null || m.left > 0))
    .sort((a, b) => Number(b.unlimited) - Number(a.unlimited) || a.until.localeCompare(b.until) || a.id! - b.id!);
}

const note = (what: string, e: unknown) => console.error(what, e instanceof Error ? e.message.slice(0, 100) : "Error");

export async function signUp(deps: Deps, user: string, practice: string, role: string): Promise<Answer> {
  const start = await deps.rpc("teamup_signup_start", { p_user: user, p_practice: practice, p_role: role }) as {
    go?: string;
    why?: Why;
    ask: string;
    event: number;
    customer: number;
    url: string;
    on: string;
    again: boolean;
  };
  if (start.go) return { go: start.go, why: start.why ?? "not_ready" };
  const no = async (why: Why): Promise<Answer> => {
    await deps.rpc("teamup_ask_answered", { p_ask: start.ask, p_answer: why === "unsure" ? "unsure" : "no" });
    return { go: start.url, why };
  };
  // TeamUp has the spot by now. If it can't be saved here, the next copy brings it.
  const yes = async (attendance: number, membership: string | null): Promise<Answer> => ({
    ok: true,
    signup_id: await deps.rpc("teamup_ask_answered", {
      p_ask: start.ask,
      p_answer: "done",
      p_attendance: attendance,
      ...(membership ? { p_membership: membership } : {}),
    }).catch((e) => {
      note("teamup-signup couldn't save", e);
      return null;
    }) as string | null,
  });

  let plans;
  try {
    // An earlier try that never got an answer may have worked.
    const had = start.again ? await registered(deps, start.event, start.customer) : null;
    if (had !== null) return await yes(had, null);
    // Staff can overfill a practice in TeamUp, and this asks as staff, so it looks for a free spot itself.
    const event = await teamup(deps, `events/${start.event}?fields=id,status,is_full,max_occupancy,attending_count`);
    const most = int(event.max_occupancy) || Infinity;
    if (event.status !== "active") return await no("not_ready");
    if (event.is_full === true || (int(event.attending_count) ?? 0) >= most) return await no("full");
    plans = await covers(deps, start.customer, start.on);
  } catch (e) {
    note("teamup-signup couldn't look", e);
    return await no(e instanceof Refused ? "refused" : "not_ready");
  }
  if (!plans.length) return await no("pay");

  for (const plan of plans) {
    try {
      const made = await teamup(deps, `events/${start.event}/register`, {
        customer: start.customer,
        customer_membership: plan.id,
      });
      const attendance = int(made.attendance);
      if (attendance === null) throw new Unsure("unreadable");
      return await yes(attendance, plan.name);
    } catch (e) {
      if (e instanceof Refused) {
        note("teamup-signup refused", e);
        continue; // that membership doesn't cover it; another may
      }
      if (!(e instanceof Unsure)) throw e;
      note("teamup-signup unsure", e);
      const attendance = await registered(deps, start.event, start.customer).catch(() => null);
      return attendance === null ? await no("unsure") : await yes(attendance, plan.name);
    }
  }
  return await no("refused");
}

/** look: only say whether canceling now is late, and change nothing. */
export async function cancel(deps: Deps, user: string, signup: string, look: boolean): Promise<Answer> {
  const start = await deps.rpc("teamup_cancel_start", { p_user: user, p_signup: signup, p_look: look }) as {
    go?: string;
    why?: Why;
    ask?: string;
    event: number;
    customer: number;
    attendance: number;
    url: string;
  };
  if (start.go) return { go: start.go, why: start.why ?? "not_ready" };
  const answered = (answer: string, late = false) =>
    start.ask
      ? deps.rpc("teamup_ask_answered", { p_ask: start.ask, p_answer: answer, p_late: late })
      : Promise.resolve(null);

  let late: boolean;
  try {
    const event = await teamup(deps, `events/${start.event}?fields=id,late_cancel_deadline`);
    const deadline = text(event.late_cancel_deadline);
    late = deadline !== null && Date.now() > Date.parse(deadline);
  } catch (e) {
    note("teamup-signup couldn't look", e);
    await answered("no");
    return { go: start.url, why: "not_ready" };
  }
  if (look) return { ok: true, signup_id: signup, late };
  try {
    await teamup(deps, `events/${start.event}/unregister`, { customer: start.customer, is_late_cancel: late });
  } catch (e) {
    note("teamup-signup cancel", e);
    // Lost on the way, or already canceled there: what TeamUp has now decides.
    const still = await registered(deps, start.event, start.customer).catch(() => undefined);
    if (still !== null) {
      await answered(e instanceof Refused && still !== undefined ? "no" : "unsure");
      return { go: start.url, why: e instanceof Refused && still !== undefined ? "refused" : "unsure" };
    }
  }
  await answered("done", late).catch((e) => note("teamup-signup couldn't save", e));
  return { ok: true, signup_id: signup, late };
}
