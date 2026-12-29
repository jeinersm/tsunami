// The design rules in docs/architecture.md ("Rules the tests enforce"), checked against the code itself so a change
// that breaks one fails CI instead of waiting for a reviewer to notice. The database's half of these rules is in
// tests/db_test.sql ("architecture rules").
import { assertEquals } from "jsr:@std/assert@1";
import ts from "npm:typescript@5.8.3";

const root = new URL("../../", import.meta.url);
const read = (path: string) => Deno.readTextFileSync(new URL(path, root));
const list = (dir: string, ext: string): string[] => {
  const out: string[] = [];
  for (const entry of Deno.readDirSync(new URL(dir, root))) {
    const path = dir + entry.name;
    if (entry.isDirectory && entry.name !== "vendor" && entry.name !== "node_modules") {
      out.push(...list(path + "/", ext));
    } else if (entry.isFile && entry.name.endsWith(ext)) out.push(path);
  }
  return out.sort();
};
const siteFiles = () => list("site/", ".js");
const functionFiles = () => list("supabase/functions/", ".ts");

// Every direct table write: `x.from("table").insert(` and the like (supabase-js puts the write first in the chain).
export function tableWrites(source: string): string[] {
  return [...source.matchAll(/\.from\(\s*"(\w+)"\s*\)\s*\.(insert|update|upsert|delete)\(/g)]
    .map((m) => `${m[1]}.${m[2]}`);
}
// `.from(` with anything but a string literal would hide a write from tableWrites.
export function hiddenTables(source: string): string[] {
  return [...source.matchAll(/(\b[\w$]+)\s*\.from\(\s*(?!["\s])/g)]
    .filter((m) => !["Array", "Uint8Array", "Buffer", "Object"].includes(m[1]))
    .map((m) => m[0]);
}
const writesIn = (files: string[]) =>
  [...new Set(files.flatMap((f) => tableWrites(read(f)).map((w) => w.split(".")[0])))].sort();

// Staff settings the Coach tools edit directly. Row level security lets only a coach (or an admin, for cohorts)
// write them; db_test.sql checks those policies. Booking, paying, refunds and memberships never appear here: they
// go through database functions (docs/decisions/0001, 0002).
const SITE_MAY_WRITE = ["invites", "plans", "player_cohorts", "practices", "settings", "tiers", "venues"];
// The one table an Edge Function writes directly: saving the Stripe customer id on the profile.
const FUNCTIONS_MAY_WRITE = ["profiles"];

Deno.test("rule: the site writes tables directly only for the staff settings it edits", () => {
  assertEquals(writesIn(siteFiles()), SITE_MAY_WRITE);
});

Deno.test("rule: Edge Functions write tables directly only to save the Stripe customer on a profile", () => {
  assertEquals(writesIn(functionFiles()), FUNCTIONS_MAY_WRITE);
  const writes = functionFiles().flatMap((f) => tableWrites(read(f)));
  assertEquals(writes, ["profiles.update"]);
  // Money tables (payments, credits, memberships, signups) change only through database functions.
});

Deno.test("rule: every table the site or a function names is a literal, so the write rules can see it", () => {
  assertEquals([...siteFiles(), ...functionFiles()].flatMap((f) => hiddenTables(read(f)).map((h) => `${f}: ${h}`)), []);
});

// Static imports between the site's own modules. Coach tools load later with import(), which is not a cycle risk.
export function importGraph(files: Record<string, string>): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(files).map((
      [name, src],
    ) => [name, [...src.matchAll(/^import\s[^;]*?from\s+"\.\/([\w-]+\.js)(?:\?[^"]*)?";/gms)].map((m) => m[1])]),
  );
}
export function findCycle(graph: Record<string, string[]>): string[] | null {
  const state: Record<string, number> = {}, path: string[] = [];
  const visit = (n: string): string[] | null => {
    if (state[n] === 1) return [...path.slice(path.indexOf(n)), n];
    if (state[n] === 2) return null;
    state[n] = 1;
    path.push(n);
    for (const d of graph[n] || []) {
      const c = visit(d);
      if (c) return c;
    }
    path.pop();
    state[n] = 2;
    return null;
  };
  for (const n of Object.keys(graph).sort()) {
    const c = visit(n);
    if (c) return c;
  }
  return null;
}

Deno.test("rule: the site's modules import each other without a cycle", () => {
  const files = Object.fromEntries(siteFiles().filter((f) => !f.includes("/", 5)).map((f) => [f.slice(5), read(f)]));
  assertEquals(findCycle(importGraph(files)), null);
});

// The site builds every element with h() from view-helpers.js, which sets text, never markup, so a name or note a
// member typed can't become script. Anything that parses a string as HTML or code would undo that.
function parseSource(source: string, filename = "file.js"): ts.SourceFile {
  return ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
}

const HTML_SINKS = new Set(["innerHTML", "outerHTML", "srcdoc"]);
const HTML_METHODS = new Set(["insertAdjacentHTML", "write", "writeln"]);
const CHILD_METHODS = new Set(["replaceChildren", "append", "prepend", "before", "after"]);

function propNameOf(node: ts.Node): string | null {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isStringLiteralLike(node)) return node.text;
  return null;
}

// AST-based XSS/code-execution check: catches direct assignments (el.innerHTML = x), bracket access
// (el["innerHTML"] = x), object literals (h("p", { innerHTML: x })), aliased methods (const f = el.insertAdjacentHTML),
// document.write, eval(), and new Function().
export function rawHtml(source: string): string[] {
  const sf = parseSource(source);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAccessExpression(node)) {
      const name = node.name.text;
      if (HTML_SINKS.has(name) || name === "insertAdjacentHTML") {
        found.push(name);
      } else if (
        HTML_METHODS.has(name) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "document"
      ) {
        found.push(`document.${name}`);
      }
    } else if (ts.isElementAccessExpression(node)) {
      const key = propNameOf(node.argumentExpression);
      if (key && (HTML_SINKS.has(key) || key === "insertAdjacentHTML")) {
        found.push(`["${key}"]`);
      } else if (
        key &&
        HTML_METHODS.has(key) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "document"
      ) {
        found.push(`document["${key}"]`);
      }
    } else if (ts.isPropertyAssignment(node)) {
      const key = propNameOf(node.name);
      if (key && HTML_SINKS.has(key)) found.push(`${key}:`);
    } else if (ts.isShorthandPropertyAssignment(node)) {
      if (HTML_SINKS.has(node.name.text)) found.push(`${node.name.text}:`);
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "eval") {
      found.push("eval(");
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Function") {
      found.push("new Function(");
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

Deno.test("rule: the site never turns a string into HTML or code", () => {
  assertEquals(siteFiles().flatMap((f) => rawHtml(read(f)).map((h) => `${f}: ${h}`)), []);
});

// The DOM's own child methods write a missing value out as the word "null" (a coach saw "nullnull" in the member
// panel, Dec 22). view-helpers.js wraps them in fill() and add(), which leave missing values out as h() does; debug.js
// builds its own panel from known elements.
export function rawChildren(source: string): string[] {
  const sf = parseSource(source);
  const found: string[] = [];
  const isUsedAsCallable = (node: ts.Node): boolean => {
    const p = node.parent;
    if (!p) return false;
    if (ts.isCallExpression(p) && p.expression === node) return true;
    if (ts.isVariableDeclaration(p) && p.initializer === node) return true;
    if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.right === node) return true;
    return false;
  };
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAccessExpression(node) && CHILD_METHODS.has(node.name.text) && isUsedAsCallable(node)) {
      found.push(`.${node.name.text}`);
    } else if (ts.isElementAccessExpression(node)) {
      const key = propNameOf(node.argumentExpression);
      if (key && CHILD_METHODS.has(key) && isUsedAsCallable(node)) found.push(`["${key}"]`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

Deno.test("rule: the site adds children only through h(), fill() and add(), which leave missing values out", () => {
  const files = siteFiles().filter((f) => !/site\/(view-helpers|debug)\.js$/.test(f));
  assertEquals(files.flatMap((f) => rawChildren(read(f)).map((h) => `${f}: ${h}`)), []);
});

// A switch missing from one of the three would show admins a switch that does nothing, or hide one that does something.
Deno.test("rule: the feature switches are the same in the database, the site and the Features panel", () => {
  const sql = read("supabase/schema.sql")
    .match(/CREATE FUNCTION public\.feature_defaults\(\)[\s\S]*?select '(\{[^']*\})'::jsonb/)![1];
  const site = read("site/app-state.js").match(/FEATURE_DEFAULTS = Object\.freeze\(\{([^}]*)\}\)/)![1];
  const defaults = Object.fromEntries([...site.matchAll(/(\w+): (true|false)/g)].map((m) => [m[1], m[2] === "true"]));
  assertEquals(defaults, JSON.parse(sql));
  const panel = read("site/coach-features.js").match(/export const FEATURES = \[([\s\S]*?)\n\];/)![1];
  assertEquals([...panel.matchAll(/^\s+key: "(\w+)"/gm)].map((m) => m[1]).sort(), Object.keys(defaults).sort());
});

Deno.test("rule: no Stripe secret, restricted or webhook key is in the code, tests, scripts or docs", () => {
  const text = [".md", ".js", ".cjs", ".ts", ".sql", ".yml", ".toml", ".py", ".sh", ".html", ".json"];
  const files = ["site/", "supabase/", "tests/", "scripts/", "docs/", ".github/"]
    .flatMap((dir) => text.flatMap((ext) => list(dir, ext)));
  for (const entry of Deno.readDirSync(root)) if (entry.isFile && entry.name.endsWith(".md")) files.push(entry.name);
  const key = /\b(sk|rk)_(live|test)_[0-9A-Za-z]{20,}|\bwhsec_[0-9A-Za-z]{20,}/;
  assertEquals(files.length > 100, true);
  assertEquals([...new Set(files)].filter((f) => key.test(read(f))), []);
});

// The checks above are only as good as their pattern matching, so each one must catch a planted break.
Deno.test("the rule checks catch what they are meant to", () => {
  assertEquals(tableWrites(`await sb.from("payments")\n  .insert({ amount_cents: 1 })`), ["payments.insert"]);
  assertEquals(tableWrites(`sb.from("signups").select("*").eq("id", 1)`), []);
  assertEquals(hiddenTables(`sb.from(table).delete()`), ["sb.from("]);
  assertEquals(hiddenTables(`Array.from(rows); sb.from("x").select()`), []);
  assertEquals(rawHtml(`el.innerHTML = note; el.insertAdjacentHTML("beforeend", x); eval(s)`).length, 3);
  assertEquals(rawHtml(`h("p", { innerHTML: note })`).length, 1);
  assertEquals(rawHtml(`el["innerHTML"] = note; const f = el.insertAdjacentHTML; f("beforeend", x)`).length, 2);
  assertEquals(rawHtml(`h("p", { text: note }); el.textContent = note`), []);
  assertEquals(rawChildren(`box.replaceChildren(a, maybe ? b : null); list.append(row)`).length, 2);
  assertEquals(rawChildren(`const ap = list.append; box["prepend"](a)`).length, 2);
  assertEquals(rawChildren(`fill(box, a); add(list, row); x.appendChild(y)`), []);
  assertEquals(
    findCycle(importGraph({
      "a.js": `import { b } from "./b.js?v=__BUILD__";`,
      "b.js": `import {\n  a\n} from "./a.js?v=__BUILD__";`,
    })),
    ["a.js", "b.js", "a.js"],
  );
  assertEquals(findCycle(importGraph({ "a.js": `import { b } from "./b.js";`, "b.js": "" })), null);
  assertEquals(/\b(sk|rk)_(live|test)_[0-9A-Za-z]{20,}/.test("sk_live_" + "51AbCdEfGhIjKlMnOpQrStUv"), true);
});
