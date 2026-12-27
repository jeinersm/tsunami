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

export interface ResendConfig {
  apiKey: string;
  from: string;
  replyTo?: string;
  endpoint?: string;
  fetchFn?: typeof fetch;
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

// Resend HTTPS API error classification: 422 (invalid recipient or payload) is permanent; 401/403 (bad key/domain),
// 429 (rate limit), and 5xx are transient so queued emails retry on the next minute.
export function resendFailure(status: number, bodyText: string): EmailResult {
  let detail = bodyText.trim();
  try {
    const parsed = JSON.parse(bodyText) as { message?: string; name?: string };
    if (parsed?.message) detail = parsed.name ? `${parsed.name}: ${parsed.message}` : parsed.message;
  } catch { /* plain text body */ }
  const error = `Resend ${status}${detail ? `: ${detail}` : ""}`.slice(0, 500);
  return { ok: false, permanent: status === 422, error };
}

export function createResendSender(cfg: ResendConfig): (email: Email) => Promise<EmailResult> {
  const endpoint = cfg.endpoint || "https://api.resend.com/emails";
  const fetchFn = cfg.fetchFn || fetch;
  return async (e: Email): Promise<EmailResult> => {
    const res = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: cfg.from,
        to: [e.to_email],
        subject: e.subject,
        text: e.body,
        ...(cfg.replyTo ? { reply_to: cfg.replyTo } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text().catch(() => "");
    if (res.ok) return { ok: true };
    return resendFailure(res.status, text);
  };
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


export function resolveResendFrom(emailFrom: string, smtpUser: string, fromName: string): string | null {
  const raw = (emailFrom || smtpUser).trim();
  if (!raw) return null;
  return raw.includes("<") ? raw : `${fromName} <${raw}>`;
}
