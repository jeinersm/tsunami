// Runs the deployed Edge Functions themselves (each supabase/functions/*/index.ts), not only the code they share. They
// make their own Supabase and Stripe clients, so this answers what those clients ask: sign-ins from tokens made here,
// tables and database functions from a real local Postgres, and Stripe from the harness's fake.
import { FakeStripe, freshDatabase, rpcFor, type Sql, uniq, WEBHOOK_SECRET } from "./harness.ts";

export const SITE = "https://signup.example.test";
export const CRON_TOKEN = "test-cron-token";
const API = "http://supabase.test";

type Handler = (req: Request) => Response | Promise<Response>;
export type Answer = { status: number; body: Record<string, unknown> };

const b64 = (value: unknown) =>
  btoa(JSON.stringify(value)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export async function liveFunctions(dbName: string, env: Record<string, string> = {}) {
  const sql: Sql = await freshDatabase(dbName);
  const rpc = rpcFor(sql) as unknown as (fn: string, args: Record<string, unknown>) => Promise<unknown>;
  const stripe = new FakeStripe();
  const tokens = new Map<string, string>(); // the access tokens the Auth server gave out, and whose they are
  const softDeleted: string[] = [];
  const outside: { url: string; headers: Headers }[] = []; // requests to anywhere else, such as a phone's push service
  let outsideStatus = 201;
  // Called before each database function: "before" loses the request on its way, "after" loses only the answer.
  let loses: (fn: string) => "before" | "after" | undefined = () => undefined;

  // The few PostgREST requests the functions make: filters by column, and a signup with its practice and code.
  async function table(name: string, url: URL, req: Request): Promise<Response> {
    if (!/^[a-z_]+$/.test(name)) throw new Error("bad table name");
    const values: string[] = [], where: string[] = [];
    for (const [column, filter] of url.searchParams) {
      if (["select", "limit", "columns"].includes(column)) continue;
      const [, op, value] = filter.match(/^(eq|neq|is)\.(.*)$/) ?? [];
      if (!op || !/^[a-z_]+$/.test(column)) throw new Error(`The fake can't filter ${column}=${filter}`);
      if (op === "is") where.push(`${column} is null`);
      else where.push(`${column}::text ${op === "eq" ? "=" : "<>"} $${values.push(value)}`);
    }
    const only = where.length ? ` where ${where.join(" and ")}` : "";
    let rows: Record<string, unknown>[];
    if (req.method === "PATCH") {
      const sets = Object.entries(await req.json()).map(([k, v]) => `${k} = $${values.push(v as string)}`);
      rows = await sql.unsafe(`update public.${name} set ${sets.join(", ")}${only} returning *`, values);
    } else rows = await sql.unsafe(`select * from public.${name}${only}`, values);
    if (name === "signups" && url.searchParams.get("select")?.includes("practices(")) {
      for (const s of rows) {
        [s.practices] = await sql`select title, name, kind, starts_at from public.practices
                                  where id = ${s.practice_id as string}`;
        const [code] = await sql`select code, percent_off from public.discount_codes
                                 where id = ${(s.discount_code_id ?? null) as string | null}`;
        s.discount_codes = code ?? null;
      }
    }
    if (!req.headers.get("Accept")?.includes("vnd.pgrst.object")) return reply(rows);
    return rows.length === 1
      ? reply(rows[0])
      : reply({ code: "PGRST116", details: `The result contains ${rows.length} rows`, message: "Not one row" }, 406);
  }

  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.origin !== API) {
      outside.push({ url: req.url, headers: req.headers });
      return new Response(null, { status: outsideStatus });
    }
    if (url.pathname === "/auth/v1/user") {
      const id = tokens.get(req.headers.get("Authorization")?.replace("Bearer ", "") ?? "");
      return id ? reply({ id, aud: "authenticated" }) : reply({ code: "bad_jwt", message: "invalid JWT" }, 403);
    }
    const account = url.pathname.match(/^\/auth\/v1\/admin\/users\/([\w-]+)$/);
    if (account && req.method === "DELETE") {
      if (!(await req.json()).should_soft_delete) throw new Error("This would really delete the account.");
      softDeleted.push(account[1]);
      return reply({});
    }
    const call = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
    if (call) {
      const lost = loses(call[1]);
      try {
        if (lost === "before") throw new TypeError("connection lost before " + call[1]);
        const answer = await rpc(call[1], await req.json());
        if (lost) throw new TypeError("connection lost after " + call[1]);
        return reply(answer);
      } catch (e) {
        if (e instanceof TypeError && lost) throw e;
        const { code, message } = e as { code?: string; message: string };
        return reply({ code, message, details: null, hint: null }, 400);
      }
    }
    const from = url.pathname.match(/^\/rest\/v1\/(\w+)$/);
    if (from) return await table(from[1], url, req);
    throw new Error(`The fake Supabase doesn't know ${req.method} ${url.pathname}`);
  };

  const settings = {
    SUPABASE_URL: API,
    SUPABASE_SERVICE_ROLE_KEY: "test-only",
    STRIPE_SECRET_KEY: "sk_test_fake_key",
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    SITE_URL: SITE,
    MONEY_CHECK_TOKEN: CRON_TOKEN,
    ...env,
  };
  for (const [name, value] of Object.entries(settings)) Deno.env.set(name, value);
  const lib = await import("../../supabase/functions/_shared/lib.ts");
  const portals: Record<string, unknown>[] = [];
  const renamed: { id: string; name?: string }[] = [];
  Object.assign(lib.stripe, {
    ...Object.fromEntries(
      ["charges", "checkout", "events", "invoices", "paymentIntents", "paymentMethods", "refunds", "subscriptions"]
        .map((name) => [name, stripe[name as keyof FakeStripe]]),
    ),
    customers: {
      ...stripe.customers,
      create: async () => ({ id: uniq("cus") }),
      update: async (id: string, params: { name?: string; email?: string }) => {
        if (!params.email) renamed.push({ id, name: params.name }); // sync-customer sends the name alone
        return { id };
      },
    },
    billingPortal: {
      sessions: {
        create: async (params: Record<string, unknown>) => {
          portals.push(params);
          return { url: "https://billing.stripe.com/p/session/test" };
        },
      },
    },
  });

  // Each index.ts hands its handler to Deno.serve; keep the handler instead of opening a port.
  const handlers = new Map<string, Handler>();
  const realServe = Deno.serve;
  for (const entry of Deno.readDirSync(new URL("../../supabase/functions/", import.meta.url))) {
    if (!entry.isDirectory || entry.name.startsWith("_")) continue;
    Object.defineProperty(Deno, "serve", {
      configurable: true,
      value: (handler: Handler) => handlers.set(entry.name, handler),
    });
    await import(`../../supabase/functions/${entry.name}/index.ts`);
  }
  Object.defineProperty(Deno, "serve", { configurable: true, value: realServe });

  // Signed in as this person; twoStep: with the code from their authenticator app too.
  function signIn(id: string, twoStep = false) {
    const token = `${b64({ alg: "HS256" })}.${b64({ sub: id, aal: twoStep ? "aal2" : "aal1" })}.${uniq("sig")}`;
    tokens.set(token, id);
    return token;
  }
  async function send(name: string, req: Request): Promise<Answer> {
    const res = await handlers.get(name)!(req);
    const text = await res.text();
    return { status: res.status, body: text.startsWith("{") ? JSON.parse(text) : { text } };
  }
  const call = (
    name: string,
    body: unknown = {},
    opts: { token?: string; method?: string; headers?: Record<string, string> } = {},
  ) => {
    const method = opts.method ?? "POST";
    return send(
      name,
      new Request(`${API}/functions/v1/${name}`, {
        method,
        headers: { Origin: SITE, ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}), ...opts.headers },
        body: method === "POST" ? JSON.stringify(body) : undefined,
      }),
    );
  };
  return {
    sql,
    stripe,
    portals,
    renamed,
    softDeleted,
    outside,
    names: [...handlers.keys()].sort(),
    signIn,
    call,
    send,
    loseAnswers: (when: typeof loses) => loses = when,
    pushAnswers: (status: number) => outsideStatus = status,
    // An event as Stripe sends it, signed; the webhook then confirms or refunds as it does live.
    stripeSends: async (event: Record<string, unknown>, secret?: string) =>
      await send("stripe-webhook", await stripe.signedRequest(event, secret)),
  };
}

// A mail server that takes one password and keeps what it is sent.
export function mailServer(password: string) {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const mail: string[] = [];
  (async () => {
    for await (const conn of listener) serve(conn).catch(() => {});
  })();
  async function serve(conn: Deno.Conn) {
    const say = (line: string) => conn.write(new TextEncoder().encode(line + "\r\n"));
    let waiting = "", inData = false;
    await say("220 mail.test ESMTP");
    const decoder = new TextDecoder();
    for await (const chunk of conn.readable) {
      waiting += decoder.decode(chunk, { stream: true });
      while (true) {
        const end = inData ? "\r\n.\r\n" : "\r\n";
        const at = waiting.indexOf(end);
        if (at < 0) break;
        const line = waiting.slice(0, at);
        waiting = waiting.slice(at + end.length);
        if (inData) {
          mail.push(line);
          inData = false;
          await say("250 Kept");
        } else if (/^EHLO/i.test(line)) await say("250-mail.test\r\n250 AUTH PLAIN");
        else if (/^AUTH PLAIN/i.test(line)) {
          const given = atob(line.split(" ")[2]).split("\0")[2];
          await say(given === password ? "235 Welcome" : "535 Wrong password");
        } else if (/^DATA/i.test(line)) {
          inData = true;
          await say("354 Go on");
        } else await say(/^QUIT/i.test(line) ? "221 Bye" : "250 OK");
      }
    }
  }
  return { port: (listener.addr as Deno.NetAddr).port, mail, close: () => listener.close() };
}
