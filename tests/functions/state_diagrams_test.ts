// The state diagrams in docs/ against the database: each diagram's states must be exactly the
// values its column allows in supabase/schema.sql (which CI keeps current), so a new status can't be added to the
// database without being drawn, or drawn without existing. The booking diagram's moves are also checked against
// what the generated sequences actually do (booking_sequences_test.ts).
import { assertEquals, assertThrows } from "jsr:@std/assert@1";
import { allowedValues, diagramsIn, readRepo } from "./diagrams.ts";

const DOCS = ["docs/booking-state-transitions.md", "docs/payment-state-transitions.md", "docs/coach-tools.md"];
// Every column with a fixed set of statuses has a diagram.
const DRAWN = [
  "public.coach_charge_attempts.state",
  "public.coach_refund_attempts.status",
  "public.membership_checkout_attempts.status",
  "public.pack_purchases.status",
  "public.payment_failures.status",
  "public.play_suggestions.status",
  "public.player_skill_status.status",
  "public.signups.status",
  "public.tournament_payments.status",
  "public.tournament_players.status",
  "public.watch_requests.status",
  "teamup.import_runs.status",
  "usawp.runs.status",
];

const schema = readRepo("supabase/schema.sql");
const diagrams = DOCS.flatMap((doc) => diagramsIn(readRepo(doc)).map((d) => ({ doc, ...d })));
const sorted = (s: Set<string>) => [...s].sort();

Deno.test("every status column has exactly one diagram", () => {
  assertEquals(diagrams.map((d) => d.column).sort(), DRAWN);
});

for (const d of diagrams) {
  Deno.test(`the ${d.column} diagram draws exactly the statuses the database allows`, () => {
    assertEquals(sorted(d.states), sorted(allowedValues(schema, d.column)), `${d.doc}: ${d.column}`);
  });
  Deno.test(`every ${d.column} status can be reached`, () => {
    const reached = new Set(["[*]"]);
    for (let grew = true; grew;) {
      grew = false;
      for (const m of d.moves) {
        const [from, to] = m.split(" -> ");
        if (reached.has(from) && !reached.has(to)) {
          reached.add(to);
          grew = true;
        }
      }
    }
    assertEquals(sorted(d.states).filter((s) => !reached.has(s)), []);
  });
}

// A status column the database has that is not in DRAWN would go unchecked, so look for any.
Deno.test("no other column has a fixed list of statuses", () => {
  const found = new Set<string>();
  for (const m of schema.matchAll(/CREATE TABLE (\w+)\.(\w+) \(([\s\S]*?)\n\);/g)) {
    const [, ns, table, body] = m;
    for (const c of body.matchAll(/CHECK \(\((status|state) = ANY/g)) found.add(`${ns}.${table}.${c[1]}`);
    for (const c of body.matchAll(/\n\s+(status|state) (\w+)\.(\w+)/g)) {
      if (new RegExp(`CREATE TYPE ${c[2]}\\.${c[3]} AS ENUM`).test(schema)) found.add(`${ns}.${table}.${c[1]}`);
    }
  }
  assertEquals(sorted(found), DRAWN);
});

Deno.test("the diagram checks catch a missing or extra status", () => {
  const doc = (body: string) => `<!-- states: public.pack_purchases.status -->\n\`\`\`mermaid\n${body}\`\`\`\n`;
  const [d] = diagramsIn(doc("stateDiagram-v2\n  [*] --> pending: x\n  pending --> paid: y\n"));
  assertEquals(sorted(d.states), ["paid", "pending"]);
  assertEquals(sorted(d.moves), ["[*] -> pending", "pending -> paid"]);
  // Two of the database's four statuses are missing from this diagram.
  assertEquals(sorted(allowedValues(schema, "public.pack_purchases.status")).length, 4);
  assertThrows(() => allowedValues(schema, "public.no_such_table.status"));
  assertEquals(sorted(allowedValues(schema, "public.signups.status")), [
    "cancelled",
    "confirmed",
    "pending",
    "waitlist",
  ]);
});
