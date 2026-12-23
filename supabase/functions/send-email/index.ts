// POST /functions/v1/send-email   (pg_cron through public.request_email_send, with x-cron-token; or an admin)
// Sends the emails waiting in email_outbox (20261222040000_send_email_outbox.sql; see _shared/email.ts) through the
// club's Gmail account, the one Supabase Auth uses for sign-up and password emails.
// Secrets: SMTP_USER (the Gmail address) and SMTP_PASSWORD (a Google app password for it). Optional: SMTP_HOST
// (default smtp.gmail.com), SMTP_PORT (default 465; Edge Functions cannot reach ports 25 or 587), EMAIL_FROM_NAME
// (default SF Tsunami), EMAIL_REPLY_TO.
// The cron token is the money check's (secret MONEY_CHECK_TOKEN, Vault money_check_token).
import nodemailer from "npm:nodemailer@10.6.7";
import { callerFromRequest, fail, json, preflight, rpc, TWO_STEP_NEEDED } from "../_shared/lib.ts";
import { type Email, type EmailResult, sendEmailBatch, smtpFailure } from "../_shared/email.ts";

const TOKEN = Deno.env.get("MONEY_CHECK_TOKEN") ?? "";
const SMTP = {
  host: Deno.env.get("SMTP_HOST") || "smtp.gmail.com",
  port: Number(Deno.env.get("SMTP_PORT") || 465),
  user: Deno.env.get("SMTP_USER") ?? "",
  password: Deno.env.get("SMTP_PASSWORD") ?? "",
};
const FROM_NAME = Deno.env.get("EMAIL_FROM_NAME") || "SF Tsunami";
const REPLY_TO = Deno.env.get("EMAIL_REPLY_TO") || undefined;

function sameToken(given: string): boolean {
  if (!TOKEN || given.length !== TOKEN.length) return false;
  let diff = 0;
  for (let i = 0; i < TOKEN.length; i++) diff |= TOKEN.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  const early = preflight(req);
  if (early) return early;
  if (!sameToken(req.headers.get("x-cron-token") ?? "")) {
    const caller = await callerFromRequest(req);
    if (!caller) return fail("Sign in first.", 401);
    if (!caller.isAdmin) return fail(caller.needsTwoStep ? TWO_STEP_NEEDED : "Admins only.", 403);
  }
  if (!SMTP.user || !SMTP.password) return fail("Email is not set up: set SMTP_USER and SMTP_PASSWORD.", 503);
  const transport = nodemailer.createTransport({
    host: SMTP.host,
    port: SMTP.port,
    secure: SMTP.port === 465,
    auth: { user: SMTP.user, pass: SMTP.password },
    pool: true,
    maxConnections: 1,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  try {
    // Sign in first: a wrong or revoked app password must not use up the emails' tries. They wait for the next minute.
    try {
      await transport.verify();
    } catch (e) {
      console.error("send-email: could not sign in to the mail server", e);
      return fail("Could not sign in to the mail server. The emails will be tried again.", 502);
    }
    const send = async (e: Email): Promise<EmailResult> => {
      try {
        await transport.sendMail({
          from: { name: FROM_NAME, address: SMTP.user },
          replyTo: REPLY_TO,
          to: e.to_email,
          subject: e.subject,
          text: e.body,
        });
        return { ok: true };
      } catch (err) {
        return smtpFailure(err);
      }
    };
    return json(await sendEmailBatch({ rpc, send }, 20));
  } catch (e) {
    console.error("send-email failed", e);
    return fail("Could not send the emails. They will be tried again.", 502);
  } finally {
    transport.close();
  }
});
