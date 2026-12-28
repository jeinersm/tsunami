// Zero-dependency structured JSON logger with automatic PII scrubbing for Supabase Edge Functions.
// Emits one JSON object per line with consistent correlation fields (fn, request_id, stripe_event_id,
// actor_hash, duration_ms, outcome, error_code) while redacting emails, tokens, JWTs, and Stripe secrets.

export type LogLevel = "info" | "warn" | "error";

export interface LogFields {
  stripe_event_id?: string | null;
  actor_hash?: string | null;
  duration_ms?: number;
  outcome?: string;
  error_code?: string | null;
  error?: unknown;
  details?: Record<string, unknown>;
}

export interface LogEntry {
  ts: string;
  level: LogLevel;
  fn: string;
  request_id: string;
  event: string;
  stripe_event_id?: string;
  actor_hash?: string;
  duration_ms?: number;
  outcome?: string;
  error_code?: string;
  error_message?: string;
  details?: Record<string, unknown>;
}

export type LogSink = (line: string, level: LogLevel) => void;

const MAX_STRING_LEN = 500;
const MAX_DEPTH = 4;

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const STRIPE_SECRET_RE = /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}\b|\bwhsec_[A-Za-z0-9]{10,}\b/g;
const STRIPE_SENSITIVE_ID_RE = /\b(?:cus|pm|card|ba|src)_(?=[A-Za-z0-9]*[0-9A-Z])[A-Za-z0-9]{10,}\b/g;

/** Redact emails, auth tokens, JWTs, and Stripe secrets/customer IDs from a log string. */
export function scrubPii(input: string): string {
  const scrubbed = input
    .replace(BEARER_RE, "Bearer [redacted]")
    .replace(JWT_RE, "[redacted-jwt]")
    .replace(STRIPE_SECRET_RE, "[redacted-stripe-secret]")
    .replace(STRIPE_SENSITIVE_ID_RE, "[redacted-stripe-id]")
    .replace(EMAIL_RE, "[redacted-email]");
  return scrubbed.length > MAX_STRING_LEN ? `${scrubbed.slice(0, MAX_STRING_LEN)}...` : scrubbed;
}

/** Recursively scrub strings and Error objects inside structured log payloads. */
export function scrubValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return scrubPii(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error) return scrubPii(value.message || value.name);
  if (depth >= MAX_DEPTH) return "[truncated]";
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => scrubValue(item, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = scrubValue(v, depth + 1);
    }
    return out;
  }
  return scrubPii(String(value));
}

/** Stable, non-reversible 12-hex-char hash for correlating an actor without logging a raw UUID or email. */
export async function actorHash(userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  const bytes = new TextEncoder().encode(userId);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest).slice(0, 6))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Extract a safe request ID from an incoming Request or generate a fresh UUID. */
export function requestIdFrom(req?: Request): string {
  const raw = req?.headers.get("x-request-id")?.trim();
  if (raw && /^[A-Za-z0-9._-]{4,64}$/.test(raw)) return raw;
  return crypto.randomUUID();
}

/** Extract a concise, scrubbed error code from a thrown error or Stripe error object. */
export function errorCodeOf(err: unknown): string | undefined {
  if (!err || typeof err !== "object") return undefined;
  const e = err as { code?: unknown; type?: unknown; name?: unknown };
  if (typeof e.code === "string" && e.code) return scrubPii(e.code);
  if (typeof e.type === "string" && e.type) return scrubPii(e.type);
  if (typeof e.name === "string" && e.name && e.name !== "Error") return scrubPii(e.name);
  return undefined;
}

const defaultSink: LogSink = (line, level) => {
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
};

export interface Logger {
  readonly requestId: string;
  info(event: string, fields?: LogFields): LogEntry;
  warn(event: string, fields?: LogFields): LogEntry;
  error(event: string, fields?: LogFields): LogEntry;
  child(extra: { request_id?: string; stripe_event_id?: string | null; actor_hash?: string | null }): Logger;
}

export function createLogger(
  fn: string,
  base: { request_id?: string; stripe_event_id?: string | null; actor_hash?: string | null } = {},
  sink: LogSink = defaultSink,
): Logger {
  const requestId = base.request_id || crypto.randomUUID();

  function emit(level: LogLevel, event: string, fields: LogFields = {}): LogEntry {
    const stripeEventId = fields.stripe_event_id ?? base.stripe_event_id ?? undefined;
    const actor = fields.actor_hash ?? base.actor_hash ?? undefined;
    const errCode = fields.error_code ?? errorCodeOf(fields.error);
    const errMsg = fields.error !== undefined
      ? scrubPii(fields.error instanceof Error ? fields.error.message : String(fields.error))
      : undefined;

    const entry: LogEntry = {
      ts: new Date().toISOString(),
      level,
      fn,
      request_id: requestId,
      event: scrubPii(event),
      ...(stripeEventId ? { stripe_event_id: scrubPii(stripeEventId) } : {}),
      ...(actor ? { actor_hash: scrubPii(actor) } : {}),
      ...(fields.duration_ms !== undefined ? { duration_ms: Math.max(0, Math.round(fields.duration_ms)) } : {}),
      ...(fields.outcome ? { outcome: scrubPii(fields.outcome) } : {}),
      ...(errCode ? { error_code: scrubPii(errCode) } : {}),
      ...(errMsg ? { error_message: errMsg } : {}),
      ...(fields.details ? { details: scrubValue(fields.details) as Record<string, unknown> } : {}),
    };

    sink(JSON.stringify(entry), level);
    return entry;
  }

  return {
    requestId,
    info: (event, fields) => emit("info", event, fields),
    warn: (event, fields) => emit("warn", event, fields),
    error: (event, fields) => emit("error", event, fields),
    child: (extra) =>
      createLogger(
        fn,
        {
          request_id: extra.request_id ?? requestId,
          stripe_event_id: extra.stripe_event_id !== undefined ? extra.stripe_event_id : base.stripe_event_id,
          actor_hash: extra.actor_hash !== undefined ? extra.actor_hash : base.actor_hash,
        },
        sink,
      ),
  };
}
