// Sending the email outbox (20261222040000_send_email_outbox.sql). The database hands over the emails that may go out
// now (it applies the 2-day and 24-hour limits); this sends them one at a time and reports how each went.
import type { Rpc } from "./types.ts";

export type Email = { id: number; to_email: string; subject: string; body: string };
// permanent: the mail server refused this email outright (a bad address), so trying again cannot help.
export type EmailResult = { ok: boolean; permanent?: boolean; error?: string };
export interface EmailDeps {
  rpc: Rpc;
  send: (email: Email) => Promise<EmailResult>;
}

// How a refused send is recorded. Only a refused address (5.1.x, such as Gmail's "550 5.1.1 ... does not exist") is
// permanent. Anything else is tried again next minute, including Gmail's daily sending limit ("550 5.4.5"), which is
// not this email's fault.
export function smtpFailure(e: unknown): EmailResult {
  const err = e as { responseCode?: number; message?: string; response?: string } | null;
  const text = err?.response || err?.message || String(e);
  const code = Number(err?.responseCode ?? 0);
  return { ok: false, permanent: code >= 500 && code < 600 && /\b5\.1\.\d+\b/.test(text), error: text.slice(0, 500) };
}

export async function sendEmailBatch(deps: EmailDeps, limit = 20) {
  const emails = await deps.rpc<Email[]>("email_batch", { p_limit: limit });
  let sent = 0, failed = 0, givenUp = 0;
  for (const e of emails) {
    let r: EmailResult;
    try {
      r = await deps.send(e);
    } catch (err) {
      r = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    await deps.rpc("email_done", {
      p_id: e.id,
      p_ok: r.ok,
      p_error: r.ok ? null : r.error || "Not sent.",
      p_permanent: !r.ok && !!r.permanent,
    });
    if (r.ok) sent++;
    else failed++;
    if (!r.ok && r.permanent) givenUp++;
  }
  return { emails: emails.length, sent, failed, given_up: givenUp };
}
