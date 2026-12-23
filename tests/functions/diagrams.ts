// Reads the state diagrams in docs/ so tests can hold them to the code (gold star plan F22). Each diagram is a Mermaid
// stateDiagram-v2 block placed right after a marker naming what it draws:
//   <!-- states: public.signups.status -->
// The marker names the table and column whose allowed values (an enum or a CHECK list in supabase/schema.sql) must be
// exactly the diagram's states.

export type Diagram = { column: string; states: Set<string>; moves: Set<string> };

const root = new URL("../../", import.meta.url);
export const readRepo = (path: string) => Deno.readTextFileSync(new URL(path, root));

// Every marked diagram in a Markdown file. A move is "from -> to", with "[*]" for a new row.
export function diagramsIn(markdown: string): Diagram[] {
  return [...markdown.matchAll(/<!-- states: ([\w.]+) -->\s*```mermaid\n([\s\S]*?)```/g)].map(([, column, body]) => {
    const states = new Set<string>(), moves = new Set<string>();
    for (const line of body.split("\n")) {
      const m = line.match(/^\s*(\[\*\]|\w+)\s*-->\s*(\[\*\]|\w+)/);
      if (!m) continue;
      moves.add(`${m[1]} -> ${m[2]}`);
      for (const s of [m[1], m[2]]) if (s !== "[*]") states.add(s);
    }
    return { column, states, moves };
  });
}

// The values a column may hold, from supabase/schema.sql: its enum type's labels, or the list in a
// `CHECK ((column = ANY (ARRAY['a'::text, ...])))` constraint on the table.
export function allowedValues(schema: string, column: string): Set<string> {
  const [ns, table, col] = column.split(".");
  const create = schema.match(new RegExp(`CREATE TABLE ${ns}\\.${table} \\(([\\s\\S]*?)\\n\\);`));
  if (!create) throw new Error(`No table ${ns}.${table} in schema.sql`);
  const type = create[1].match(new RegExp(`\\n\\s+${col} ${ns}\\.(\\w+)`));
  if (type) {
    const e = schema.match(new RegExp(`CREATE TYPE ${ns}\\.${type[1]} AS ENUM \\(([\\s\\S]*?)\\);`));
    if (e) return new Set([...e[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));
  }
  const check = schema.match(
    new RegExp(
      `ALTER TABLE (?:ONLY )?${ns}\\.${table}\\s+ADD CONSTRAINT \\w+ CHECK \\(\\(${col} = ANY \\(ARRAY\\[([^\\]]+)\\]`,
    ),
  );
  const inline = create[1].match(new RegExp(`CHECK \\(\\(${col} = ANY \\(ARRAY\\[([^\\]]+)\\]`));
  const list = check?.[1] ?? inline?.[1];
  if (!list) throw new Error(`No enum or CHECK list for ${column} in schema.sql`);
  return new Set([...list.matchAll(/'([^']+)'/g)].map((m) => m[1]));
}

export const bookingDiagram = () => {
  const found = diagramsIn(readRepo("docs/booking-state-transitions.md")).find((d) =>
    d.column === "public.signups.status"
  );
  if (!found) throw new Error("docs/booking-state-transitions.md has no diagram for public.signups.status");
  return found;
};
