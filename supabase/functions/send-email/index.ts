// POST /functions/v1/send-email   (pg_cron through public.request_email_send, with x-cron-token; or an admin)
// Sends the emails waiting in email_outbox (20261222040000_send_email_outbox.sql; see _shared/email.ts).
// Provider selection:
//   * Preferred (decoupled from Gmail Auth SMTP): set RESEND_API_KEY and EMAIL_FROM (e.g. alerts@tsunamipolo.org).
//   * Fallback (existing Gmail setup): set SMTP_USER and SMTP_PASSWORD. Optional: SMTP_HOST (default smtp.gmail.com),
//     SMTP_PORT (default 465; Edge Functions cannot reach ports 25 or 587).
// Optional for both: EMAIL_FROM_NAME (default SF Tsunami), EMAIL_REPLY_TO.
// Cron token: secret SEND_EMAIL_TOKEN (Vault send_email_token), falling back to MONEY_CHECK_TOKEN while unset.
import nodemailer from "npm:nodemailer@10.6.7";
import { callerFromRequest, fail, json, preflight, rpc, sameToken, TWO_STEP_NEEDED, withCors } from "../_shared/lib.ts";
import { createResendSender, type Email, type EmailResult, sendEmailBatch, smtpFailure } from "../_shared/email.ts";

const TOKEN = Deno.env.get("SEND_EMAIL_TOKEN") ?? Deno.env.get("MONEY_CHECK_TOKEN") ?? "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const EMAIL_FROM = Deno.env.get("EMAIL_FROM") ?? "";
const SMTP = {
  host: Deno.env.get("SMTP_HOST") || "smtp.gmail.com",
  port: Number(Deno.env.get("SMTP_PORT") || 465),
  user: Deno.env.get("SMTP_USER") ?? "",
  password: Deno.env.get("SMTP_PASSWORD") ?? "",
};
const FROM_NAME = Deno.env.get("EMAIL_FROM_NAME") || "SF Tsunami";
const REPLY_TO = Deno.env.get("EMAIL_REPLY_TO") || undefined;

async function handle(req: Request): Promise<Response> {
  const early = preflight(req);
  if (early) return early;
  if (!sameToken(TOKEN, req.headers.get("x-cron-token") ?? "")) {
    const caller = await callerFromRequest(req);
    if (!caller) return fail("Sign in first.", 401);
    if (!caller.isAdmin) return fail(caller.needsTwoStep ? TWO_STEP_NEEDED : "Admins only.", 403);
  }

  if (RESEND_API_KEY) {
    const rawFrom = EMAIL_FROM || SMTP.user;
    if (!rawFrom) return fail("Email is not set up: set EMAIL_FROM with RESEND_API_KEY.", 503);
    const from = rawFrom.includes("<") ? rawFrom : `${FROM_NAME} <${rawFrom}>`;
    const send = createResendSender({ apiKey: RESEND_API_KEY, from, replyTo: REPLY_TO });
    try {
      return json(await sendEmailBatch({ rpc, send }, 20));
    } catch (e) {
      console.error("send-email (Resend) failed", e);
      return fail("Could not send the emails. They will be tried again.", 502);
    }
  }

  if (!SMTP.user || !SMTP.password) {
    return fail("Email is not set up: set RESEND_API_KEY or SMTP_USER and SMTP_PASSWORD.", 503);
  }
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
}

Deno.serve(async (req) => withCors(req, await handle(req)));
