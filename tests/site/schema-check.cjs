// Checks every table, column, filter, database function and argument the site used against the real schema: all
// migrations applied to a scratch local Postgres database. Called by smoke.cjs, after the scenarios.
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { calls, ok, ROOT, SITE } = require("./harness.cjs");

const PG = {
  PGOPTIONS: "-c client_min_messages=warning",
  PGHOST: process.env.PGHOST || "127.0.0.1",
  PGUSER: process.env.PGUSER || "postgres",
  PGPASSWORD: process.env.PGPASSWORD || "postgres",
};
const DB = process.env.SITE_TEST_DB || "tsunami_site_test";

function checkSchema() {
  const psql = (args, input) =>
    execFileSync("psql", ["-v", "ON_ERROR_STOP=1", "-qAt", ...args], {
      env: { ...process.env, ...PG },
      cwd: ROOT,
      input,
      encoding: "utf8",
    });
  psql(["-d", "postgres", "-c", `drop database if exists ${DB} with (force)`]);
  psql(["-d", "postgres", "-c", `create database ${DB}`]);
  const migrations = fs.readdirSync(path.join(ROOT, "supabase/migrations"))
    .filter((f) => f.endsWith(".sql")).sort()
    .map((f) => "supabase/migrations/" + f);
  for (const f of ["tests/auth_stub.sql", ...migrations]) {
    psql(["-d", DB, "-f", f]);
  }
  const cols = new Set(
    psql([
      "-d",
      DB,
      "-c",
      "select table_name || '.' || column_name from information_schema.columns where table_schema = 'public'",
    ]).trim().split("\n"),
  );
  const tables = new Set([...cols].map((c) => c.split(".")[0]));
  const fns = {};
  for (
    const line of psql([
      "-d",
      DB,
      "-c",
      "select p.proname || ':' || coalesce(array_to_string(p.proargnames, ','), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'",
    ]).trim().split("\n")
  ) {
    const [name, args] = line.split(":");
    fns[name] = new Set(args ? args.split(",") : []);
  }
  const granted = new Set(
    psql([
      "-d",
      DB,
      "-c",
      "select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')",
    ]).trim().split("\n"),
  );
  // What each function returns: its output fields when it returns rows (returns table (...), out arguments, setof a
  // table or view, a table's row type or a composite type), else just the type (jsonb, a scalar, void), which can't be
  // checked.
  const returns = {};
  for (
    const line of psql([
      "-d",
      DB,
      "-c",
      `select p.proname || '|' || format_type(p.prorettype, null) || '|' || coalesce(
      (select string_agg(a.attname, ',' order by a.attnum) from pg_type t join pg_attribute a on a.attrelid = t.typrelid
        where t.oid = p.prorettype and t.typrelid <> 0 and a.attnum > 0 and not a.attisdropped),
      (select string_agg(u.n, ',' order by u.i) from unnest(p.proargnames, p.proargmodes) with ordinality u(n, m, i)
        where p.prorettype = 'record'::regtype and u.m in ('t', 'o')), '')
    from pg_proc p where p.pronamespace = 'public'::regnamespace`,
    ]).trim().split("\n")
  ) {
    const [name, type, fields] = line.split("|");
    const r = (returns[name] ||= { types: new Set(), fields: new Set() });
    r.types.add(type);
    for (const f of fields ? fields.split(",") : []) r.fields.add(f);
  }
  // Drift guard: the browser's list of statuses that need action must be the list usaw_warning uses.
  {
    const body = psql([
      "-d",
      DB,
      "-c",
      "select prosrc from pg_proc where proname = 'usaw_warning' and pronamespace = 'public'::regnamespace",
    ]);
    const inDb = [
      ...body.match(/usaw_status\s+in\s*\(([^)]*)\)/)[1].matchAll(/'([^']+)'/g),
    ].map((x) => x[1]).sort()
      .join("|");
    const helper =
      fs.readFileSync(path.join(SITE, "view-helpers.js"), "utf8").match(
        /usawPrompting = [^\n]*/,
      )[0];
    const inSite = [...helper.matchAll(/"([^"]+)"/g)].map((x) => x[1]).sort()
      .join("|");
    ok(
      inDb && inDb === inSite,
      `site's prompting USA Water Polo statuses match usaw_warning (${inSite} / ${inDb})`,
    );
  }
  const edge = new Set(
    fs.readdirSync(path.join(ROOT, "supabase/functions")).filter((d) =>
      !d.startsWith("_")
    ),
  );
  const called = new Set(
    calls.filter((c) => c.type === "rpc").map((c) => c.name),
  );
  // Scan browser scripts too, so we check calls on paths the scenarios above did not click through.
  const src = fs.readdirSync(SITE).filter((file) => file.endsWith(".js"))
    .map((file) => fs.readFileSync(path.join(SITE, file), "utf8")).join("\n");
  for (const m of src.matchAll(/\brpc\("(\w+)"(?:,\s*\{([^}]*)\})?/g)) {
    calls.push({
      type: "rpc",
      name: m[1],
      args: m[2] ? [...m[2].matchAll(/(p_\w+)\s*:/g)].map((x) => x[1]) : [],
    });
  }
  for (const m of src.matchAll(/\bfn\("([\w-]+)"/g)) {
    calls.push({ type: "function", name: m[1] });
  }
  for (const m of src.matchAll(/sb\.from\("(\w+)"\)/g)) {
    calls.push({ type: "table", table: m[1], cols: "*", filters: [], row: [] });
  }
  const problems = new Set();
  const seen = { tables: new Set(), rpcs: new Set(), functions: new Set() };
  for (const c of calls) {
    if (c.type === "table") {
      seen.tables.add(c.table);
      if (!tables.has(c.table)) {
        problems.add("unknown table " + c.table);
        continue;
      }
      const used = [
        ...(c.cols === "*" ? [] : c.cols.split(",").map((x) => x.trim())),
        ...c.filters,
        ...c.row,
      ];
      for (const col of used) {
        if (!cols.has(c.table + "." + col)) {
          problems.add(`unknown column ${c.table}.${col}`);
        }
      }
    } else if (c.type === "rpc") {
      seen.rpcs.add(c.name);
      if (!fns[c.name]) problems.add("unknown database function " + c.name);
      else {for (const a of c.args) {
          if (!fns[c.name].has(a)) {
            problems.add(`${c.name} has no argument ${a}`);
          }
        }}
      if (!granted.has(c.name)) problems.add(`browser may not call ${c.name}`);
    } else if (c.type === "function") {
      seen.functions.add(c.name);
      if (!edge.has(c.name)) problems.add("unknown Edge Function " + c.name);
    }
  }
  // Shapes: every field the fake returned must be one the real function returns, and every field the real function
  // returns must come back from the fake at least once, so the site is tested against the shape it really gets.
  const answered = {};
  for (const c of calls) {
    if (c.type === "rpc_result") {
      const rows = (Array.isArray(c.data) ? c.data : [c.data]).filter((x) =>
        x && typeof x === "object" && !Array.isArray(x)
      );
      (answered[c.rpc] ||= []).push(...rows);
    }
  }
  const unchecked = [];
  for (const name of [...called].sort()) {
    const real = returns[name];
    if (!real) continue;
    if (!real.fields.size) {
      unchecked.push(name + " (" + [...real.types].join("/") + ")");
      continue;
    }
    const rows = answered[name] || [];
    const keys = new Set(rows.flatMap((x) => Object.keys(x)));
    for (const k of keys) {
      if (!real.fields.has(k)) problems.add(`${name} returns no field ${k}`);
    }
    for (const f of real.fields) {
      if (!keys.has(f)) problems.add(`${name} fake never returns ${f}`);
    }
  }
  console.log(
    `INFO  rpc results not shape-checked, as they are not rows: ${
      unchecked.join(", ")
    }`,
  );
  console.log(
    "Checked against the schema: tables " + [...seen.tables].sort().join(", ") +
      "; rpc " +
      [...seen.rpcs].sort().join(", ") + "; functions " +
      [...seen.functions].sort().join(", "),
  );
  ok(
    problems.size === 0,
    "every table, column, filter, database function and argument the site used exists, and the fake returns the fields each function really returns" +
      (problems.size ? ": " + [...problems].join("; ") : ""),
  );
  psql(["-d", "postgres", "-c", `drop database if exists ${DB} with (force)`]);
}
module.exports = { checkSchema };
