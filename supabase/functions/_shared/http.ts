// Response helpers with no secrets or clients, so tests can import them without any environment.
import { allowedOrigin } from "./return_url.ts";

function currentSiteUrl(): string {
  try {
    return (Deno.env.get("SITE_URL") ?? "").replace(/\/$/, "");
  } catch {
    return "";
  }
}

export const cors: Record<string, string> = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

export function corsFor(req?: Request, siteUrl = currentSiteUrl()): Record<string, string> {
  const origin = req ? allowedOrigin(req.headers.get("Origin"), siteUrl) : null;
  return origin ? { ...cors, "Access-Control-Allow-Origin": origin } : { ...cors };
}

export function withCors(req: Request, res: Response, siteUrl = currentSiteUrl()): Response {
  const headers = new Headers(res.headers);
  headers.delete("Access-Control-Allow-Origin");
  for (const [k, v] of Object.entries(corsFor(req, siteUrl))) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export function sameToken(expected: string, given: string): boolean {
  if (!expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

export function json(body: unknown, status = 200, req?: Request) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsFor(req), "Content-Type": "application/json" },
  });
}

export function fail(message: string, status = 400, extra: Record<string, unknown> = {}, req?: Request) {
  return json({ error: message, ...extra }, status, req);
}

export function preflight(req: Request): Response | null {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsFor(req) });
  if (req.method !== "POST") return fail("Use POST.", 405, {}, req);
  return null;
}
