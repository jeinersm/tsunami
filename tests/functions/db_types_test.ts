// The Edge Functions' database calls are typed from supabase/schema.sql (gold star plan F25): db_types.ts must match
// what scripts/db_types.ts generates from it, and the generator must read the shapes it meets correctly. CI also checks
// schema.sql against the migrations, so a renamed function or argument breaks `deno task check`, not production.
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { generate, OUT } from "../../scripts/db_types.ts";

const read = (path: string) => Deno.readTextFileSync(new URL(`../../${path}`, import.meta.url));

Deno.test("db_types.ts is current with supabase/schema.sql", () => {
  if (generate(read("supabase/schema.sql")) !== read(OUT)) {
    throw new Error(`${OUT} is out of date. Run: deno run --allow-read --allow-write scripts/db_types.ts`);
  }
});

Deno.test("the generator reads arguments, defaults, enums, arrays and grants", () => {
  const out = generate(`
CREATE TYPE public.mood AS ENUM ('happy', 'sad');
CREATE FUNCTION public.f(p_id uuid, p_n integer DEFAULT 1, p_mood public.mood, p_tags text[], OUT x int) RETURNS int
CREATE FUNCTION public.g() RETURNS void
CREATE FUNCTION public.hidden(p uuid) RETURNS void
GRANT ALL ON FUNCTION public.f(p_id uuid, p_n integer DEFAULT 1, p_mood public.mood, p_tags text[], OUT x int) TO service_role;
GRANT ALL ON FUNCTION public.g() TO service_role;
GRANT ALL ON FUNCTION public.hidden(p uuid) TO authenticated;
`);
  assertStringIncludes(
    out,
    `  f: { p_id: string | null; p_n?: number | null; p_mood: "happy" | "sad" | null; p_tags: string[] | null };`,
  );
  assertStringIncludes(out, "  g: Record<string, never>;");
  assertEquals(out.includes("hidden"), false);
});
