// POST /functions/v1/close-account   The signed-in player closes their account. See _shared/close_account.ts.
import {
  admin,
  fail,
  json,
  preflight,
  rpc,
  stripe,
  stripeNotReady,
  userFromRequest,
  withCors,
} from "../_shared/lib.ts";
import { closeAccount, CloseRefused } from "../_shared/close_account.ts";

async function handle(req: Request): Promise<Response> {
  const early = preflight(req);
  if (early) return early;
  const notReady = stripeNotReady();
  if (notReady) return notReady;
  const user = await userFromRequest(req);
  if (!user) return fail("Sign in first.", 401);
  try {
    const softDeleteUser = async (id: string) => {
      const { error } = await admin.auth.admin.deleteUser(id, true);
      if (error) throw error;
    };
    return json(await closeAccount({ stripe, rpc, softDeleteUser }, user.id));
  } catch (e) {
    if (e instanceof CloseRefused) return fail(e.message, 409);
    console.error("close-account failed", e);
    return fail("Your account could not be closed completely. Try again in a few minutes, or contact the board.", 502);
  }
}

Deno.serve(async (req) => withCors(req, await handle(req)));
