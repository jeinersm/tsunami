// POST /functions/v1/teamup-copy   (pg_cron through public.request_teamup_copy, with x-cron-token)
// Copies TeamUp's practices and signups here while an admin has that on; see _shared/teamup_copy.ts. The secret
// TEAMUP_API_TOKEN is Tsunami's own key for TeamUp, made there under Settings, Integrations.
import { fail, json, preflight, rpc, sameToken, withCors } from "../_shared/lib.ts";
import { copyTeamup } from "../_shared/teamup_copy.ts";

const CRON = Deno.env.get("MONEY_CHECK_TOKEN") ?? "";

async function handle(req: Request): Promise<Response> {
  const early = preflight(req);
  if (early) return early;
  if (!sameToken(CRON, req.headers.get("x-cron-token") ?? "")) return fail("Not allowed.", 401);
  try {
    return json(await copyTeamup({ rpc, token: Deno.env.get("TEAMUP_API_TOKEN") ?? "" }) ?? { skipped: true });
  } catch (e) {
    // The message is ours or the database's, and never holds the key or a player's details.
    console.error("teamup-copy failed", e instanceof Error ? e.message.slice(0, 200) : "Error");
    return fail("Could not copy from TeamUp. It tries again in 2 minutes.", 502);
  }
}

Deno.serve(async (req) => withCors(req, await handle(req)));
