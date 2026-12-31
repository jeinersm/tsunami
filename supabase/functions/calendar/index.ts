// GET /functions/v1/calendar/<key>.ics   (verify_jwt = false: a calendar app can't sign in, so the key is the check)
// A player's practices, tournaments and club events, for the private link on their Account page (20270106180000_calendar_link.sql). Calendar
// apps ask again on their own, so changes and cancellations follow. The key is never written to our logs.
import { calendarFile, type Feed } from "../_shared/calendar.ts";
import { rpc, SITE_URL } from "../_shared/lib.ts";

const HEADERS = {
  "Cache-Control": "private, no-cache",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
};
const say = (text: string, status: number, extra: Record<string, string> = {}) =>
  new Response(text, { status, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8", ...extra } });

Deno.serve(async (req) => {
  if (req.method !== "GET" && req.method !== "HEAD") return say("Use GET.", 405, { Allow: "GET, HEAD" });
  const last = new URL(req.url).pathname.split("/").pop() ?? "";
  // The check before each publish asks without a key and reads 404 as "not deployed", so no key is a 400.
  if (last === "calendar" || last === "") return say("Use the calendar link on your Account page.", 400);
  const key = last.match(/^([0-9a-f]{64})\.ics$/)?.[1];
  try {
    const feed = key ? await rpc("calendar_feed", { p_token: key }) as Feed | null : null;
    if (!feed) return say("This calendar link no longer works. Get a new one on your Account page.", 404);
    return new Response(req.method === "HEAD" ? null : calendarFile(feed, SITE_URL), {
      headers: {
        ...HEADERS,
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": `inline; filename="${feed.neutral ? "pool" : "sf-tsunami"}.ics"`,
      },
    });
  } catch (e) {
    console.error("calendar failed", e);
    return say("The calendar isn't available right now.", 503, { "Retry-After": "600" });
  }
});
