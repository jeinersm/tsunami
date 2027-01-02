// POST /functions/v1/teamup-signup   body: {practice_id, role} to sign up, or {signup_id, look?, late?} to cancel
// For players who sign up in the app with TeamUp behind it. The database decides who may, and every answer is either
// the spot or {go, why}: TeamUp's page for that practice, and why they're sent there. See _shared/teamup_signup.ts.
import { fail, json, preflight, rpc, userFromRequest, withCors } from "../_shared/lib.ts";
import { cancel, signUp } from "../_shared/teamup_signup.ts";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function handle(req: Request): Promise<Response> {
  const early = preflight(req);
  if (early) return early;
  const user = await userFromRequest(req);
  if (!user) return fail("Sign in first.", 401);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const token = Deno.env.get("TEAMUP_API_TOKEN") ?? "";
  const id = body.signup_id ?? body.practice_id;
  if (typeof id !== "string" || !UUID.test(id)) return fail("Send practice_id or signup_id.");
  try {
    if (!token) {
      const go = await rpc("teamup_url_for", { p_user: user.id });
      return go ? json({ go, why: "not_ready" }) : fail("TeamUp isn't connected right now.", 503);
    }
    return json(
      body.signup_id
        ? await cancel({ rpc, token }, user.id, id, { look: body.look === true, late: body.late === true })
        : await signUp({ rpc, token }, user.id, id, String(body.role)),
    );
  } catch (e) {
    // P0001 is a rule the database raised, with a message for the player.
    if ((e as { code?: string }).code === "P0001") return fail((e as Error).message.replace(/^teamup_[a-z_]+: /, ""));
    console.error("teamup-signup failed", (e as Error).message.slice(0, 200));
    // unsure: TeamUp may have been asked already.
    const error = "Something went wrong. Refresh the page to see if you have a spot before you try again.";
    return json({ error, unsure: true }, 500);
  }
}

Deno.serve(async (req) => withCors(req, await handle(req)));
