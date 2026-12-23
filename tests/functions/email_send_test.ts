// Sending the email outbox (supabase/functions/_shared/email.ts, 20261222040000_send_email_outbox.sql), against a real
// local Postgres with all migrations. The mail server is faked.
// Run: deno task test:functions
import { assertEquals } from "jsr:@std/assert@1";
import { type Email, type EmailResult, sendEmailBatch, smtpFailure } from "../../supabase/functions/_shared/email.ts";
import { freshDatabase, player, rpcFor, type Sql } from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_email");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };
const reset = () => sql`delete from public.email_outbox`;

function server(answer: (e: Email) => EmailResult = () => ({ ok: true })) {
  const sent: Email[] = [];
  return {
    sent,
    send: async (e: Email) => {
      const r = answer(e);
      if (r.ok) sent.push(e);
      return r;
    },
  };
}

Deno.test("a queued email is sent once, to the player's address, with its subject and text", opts, async () => {
  await reset();
  const pia = await player(sql, "Pia");
  const [{ email }] = await sql`select email from public.profiles where id = ${pia}`;
  await sql`select public.queue_email(${pia}, 'promoted', 'A spot opened: Tuesday', 'Claim it within 2 hours.')`;
  const mail = server();
  assertEquals(await sendEmailBatch({ rpc, send: mail.send }, 20), { emails: 1, sent: 1, failed: 0, given_up: 0 });
  assertEquals(mail.sent.map((e) => [e.to_email, e.subject, e.body]), [[
    email,
    "A spot opened: Tuesday",
    "Claim it within 2 hours.",
  ]]);
  const [row] =
    await sql`select sent_at, attempts, last_error, taken_at from public.email_outbox where user_id = ${pia}`;
  assertEquals([row.sent_at !== null, row.attempts, row.last_error, row.taken_at], [true, 1, null, null]);
  assertEquals((await sendEmailBatch({ rpc, send: mail.send }, 20)).emails, 0);
  assertEquals(mail.sent.length, 1);
});

Deno.test("a mail server that fails for now leaves the email to try again, up to 5 times", opts, async () => {
  await reset();
  const ned = await player(sql, "Ned");
  await sql`select public.queue_email(${ned}, 'owed', 'You owe for Tuesday', 'A coach added you.')`;
  const down = server(() => ({ ok: false, error: "421 Try again later" }));
  for (let i = 1; i <= 5; i++) {
    assertEquals((await sendEmailBatch({ rpc, send: down.send }, 20)).failed, 1);
  }
  const [row] =
    await sql`select sent_at, attempts, last_error, taken_at from public.email_outbox where user_id = ${ned}`;
  assertEquals([row.sent_at, row.attempts, row.last_error, row.taken_at], [null, 5, "421 Try again later", null]);
  assertEquals((await sendEmailBatch({ rpc, send: server().send }, 20)).emails, 0);
});

Deno.test("an address the mail server refuses is not tried again", opts, async () => {
  await reset();
  const bo = await player(sql, "Bo");
  await sql`select public.queue_email(${bo}, 'owed', 'You owe for Tuesday', 'A coach added you.')`;
  const refuses = server(() => ({ ok: false, permanent: true, error: "550 No such user" }));
  assertEquals((await sendEmailBatch({ rpc, send: refuses.send }, 20)).failed, 1);
  const [row] = await sql`select attempts, last_error from public.email_outbox where user_id = ${bo}`;
  assertEquals([row.attempts, row.last_error], [5, "550 No such user"]);
  assertEquals((await sendEmailBatch({ rpc, send: server().send }, 20)).emails, 0);
});

Deno.test("a send that throws is recorded as not sent, and the rest of the batch still goes", opts, async () => {
  await reset();
  const al = await player(sql, "Al"), cy = await player(sql, "Cy");
  await sql`select public.queue_email(${al}, 'owed', 'First', 'x')`;
  await sql`select public.queue_email(${cy}, 'owed', 'Second', 'y')`;
  const mail = server((e) => {
    if (e.subject === "First") throw new Error("socket closed");
    return { ok: true };
  });
  assertEquals(await sendEmailBatch({ rpc, send: mail.send }, 20), { emails: 2, sent: 1, failed: 1, given_up: 0 });
  assertEquals(
    (await sql`select last_error from public.email_outbox where user_id = ${al}`)[0].last_error,
    "socket closed",
  );
});

Deno.test("an email more than 2 days old is given up, not sent", opts, async () => {
  await reset();
  const old = await player(sql, "Old");
  await sql`select public.queue_email(${old}, 'promoted', 'A spot opened', 'Claim it.')`;
  await sql`update public.email_outbox set created_at = now() - interval '49 hours' where user_id = ${old}`;
  const mail = server();
  assertEquals((await sendEmailBatch({ rpc, send: mail.send }, 20)).emails, 0);
  assertEquals(mail.sent.length, 0);
  const [row] = await sql`select sent_at, attempts, last_error from public.email_outbox where user_id = ${old}`;
  assertEquals([row.sent_at, row.attempts, row.last_error], [null, 5, "Too old to send."]);
});

Deno.test("no more than 400 emails go out in 24 hours", opts, async () => {
  await reset();
  const lots = await player(sql, "Lots");
  await sql`insert into public.email_outbox (user_id, to_email, kind, subject, body, sent_at)
            select ${lots}, 'lots@example.test', 'owed', 'Earlier', 'x', now() - interval '1 hour' from generate_series(1, 395)`;
  for (let i = 0; i < 10; i++) await sql`select public.queue_email(${lots}, 'owed', ${"Now " + i}, 'x')`;
  const mail = server();
  assertEquals((await sendEmailBatch({ rpc, send: mail.send }, 20)).sent, 5);
  assertEquals((await sendEmailBatch({ rpc, send: mail.send }, 20)).emails, 0);
  assertEquals(mail.sent.map((e) => e.subject), ["Now 0", "Now 1", "Now 2", "Now 3", "Now 4"]);
  // A day later the earlier ones no longer count.
  await sql`update public.email_outbox set sent_at = sent_at - interval '24 hours' where subject = 'Earlier'`;
  assertEquals((await sendEmailBatch({ rpc, send: mail.send }, 20)).sent, 5);
});

Deno.test("two runs at once never send the same email", opts, async () => {
  await reset();
  const two = await player(sql, "Two");
  for (let i = 0; i < 6; i++) await sql`select public.queue_email(${two}, 'owed', ${"Mail " + i}, 'x')`;
  const mail = server();
  const [a, b] = await Promise.all([
    sendEmailBatch({ rpc, send: mail.send }, 3),
    sendEmailBatch({ rpc, send: mail.send }, 3),
  ]);
  assertEquals(a.sent + b.sent, 6);
  assertEquals(new Set(mail.sent.map((e) => e.id)).size, 6);
});

Deno.test("only a refused address is permanent; Gmail's sending limit and timeouts are tried again", () => {
  const smtp = (responseCode: number, response: string) =>
    Object.assign(new Error(response), { responseCode, response });
  assertEquals(
    smtpFailure(smtp(550, "550 5.1.1 The email account that you tried to reach does not exist.")).permanent,
    true,
  );
  assertEquals(smtpFailure(smtp(553, "553 5.1.3 The recipient address is not a valid address.")).permanent, true);
  assertEquals(smtpFailure(smtp(550, "550 5.4.5 Daily user sending limit exceeded.")).permanent, false);
  assertEquals(smtpFailure(smtp(421, "421 4.7.0 Try again later")).permanent, false);
  assertEquals(smtpFailure(new Error("Connection timeout")), {
    ok: false,
    permanent: false,
    error: "Connection timeout",
  });
});

Deno.test("the sending functions are closed to players and visitors", opts, async () => {
  const rows = await sql`select r.rolname, p.proname, has_function_privilege(r.rolname, p.oid, 'execute') as can
    from pg_proc p cross join (values ('anon'), ('authenticated')) r(rolname)
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('email_batch', 'email_done', 'email_room', 'email_give_up_old', 'request_email_send')`;
  assertEquals(rows.length, 10);
  assertEquals(rows.filter((r) => r.can).map((r) => `${r.rolname} ${r.proname}`), []);
});

Deno.test({
  name: "close database",
  ...opts,
  fn: async () => {
    await sql.end();
  },
});
