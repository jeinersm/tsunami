// The coach rule in the Edge Functions: a coach counts only after two-step sign-in (aal2), like public.is_coach().
import { assertEquals } from "jsr:@std/assert@1";
import { coachStatus, tokenClaims } from "../../supabase/functions/_shared/claims.ts";

// A token shaped like Supabase's (header.payload.signature, base64url). The signature is not checked here: in the
// functions, the Auth server accepts the token (admin.auth.getUser) before its claims are read.
function token(claims: Record<string, unknown>) {
  const b64url = (o: unknown) => {
    const bytes = new TextEncoder().encode(JSON.stringify(o));
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  return `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url(claims)}.signature`;
}

Deno.test("reads the claims, including names that are not plain ASCII", () => {
  const c = tokenClaims(token({ sub: "u1", aal: "aal2", user_metadata: { full_name: "Zoë Ñúñez" } }));
  assertEquals(c.sub, "u1");
  assertEquals(c.aal, "aal2");
  assertEquals((c.user_metadata as { full_name: string }).full_name, "Zoë Ñúñez");
});

Deno.test("a coach with two-step sign-in is a coach", () => {
  assertEquals(coachStatus("coach", token({ sub: "u1", aal: "aal2" })), { isCoach: true, needsTwoStep: false });
});

Deno.test("a coach signed in with only a password is not a coach yet", () => {
  assertEquals(coachStatus("coach", token({ sub: "u1", aal: "aal1" })), { isCoach: false, needsTwoStep: true });
  assertEquals(coachStatus("coach", token({ sub: "u1" })), { isCoach: false, needsTwoStep: true });
});

Deno.test("a player is never a coach, with or without two-step sign-in", () => {
  assertEquals(coachStatus("player", token({ sub: "u1", aal: "aal2" })), { isCoach: false, needsTwoStep: false });
  assertEquals(coachStatus(null, token({ sub: "u1", aal: "aal2" })), { isCoach: false, needsTwoStep: false });
});

Deno.test("a malformed token counts as no two-step sign-in", () => {
  for (const t of ["", "not-a-token", "a.!!!.c", "a." + btoa("[1,2]") + ".c"]) {
    assertEquals(coachStatus("coach", t), { isCoach: false, needsTwoStep: true });
  }
});
