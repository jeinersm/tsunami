// The staff rule in the Edge Functions: their powers are admin powers, and an admin counts only after two-step
// sign-in (aal2), like public.is_admin() (migration 024).
import { assertEquals } from "jsr:@std/assert@1";
import { staffStatus, tokenClaims } from "../../supabase/functions/_shared/claims.ts";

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

Deno.test("an admin with two-step sign-in is an admin", () => {
  assertEquals(staffStatus("admin", token({ sub: "u1", aal: "aal2" })), { isAdmin: true, needsTwoStep: false });
});

Deno.test("an admin signed in with only a password is not an admin yet", () => {
  assertEquals(staffStatus("admin", token({ sub: "u1", aal: "aal1" })), { isAdmin: false, needsTwoStep: true });
  assertEquals(staffStatus("admin", token({ sub: "u1" })), { isAdmin: false, needsTwoStep: true });
});

Deno.test("a PDC member (attendance only) has no admin powers, with or without two-step sign-in", () => {
  assertEquals(staffStatus("coach", token({ sub: "u1", aal: "aal2" })), { isAdmin: false, needsTwoStep: false });
  assertEquals(staffStatus("coach", token({ sub: "u1", aal: "aal1" })), { isAdmin: false, needsTwoStep: false });
});

Deno.test("a player is never an admin, with or without two-step sign-in", () => {
  assertEquals(staffStatus("player", token({ sub: "u1", aal: "aal2" })), { isAdmin: false, needsTwoStep: false });
  assertEquals(staffStatus(null, token({ sub: "u1", aal: "aal2" })), { isAdmin: false, needsTwoStep: false });
});

Deno.test("a malformed token counts as no two-step sign-in", () => {
  for (const t of ["", "not-a-token", "a.!!!.c", "a." + btoa("[1,2]") + ".c"]) {
    assertEquals(staffStatus("admin", t), { isAdmin: false, needsTwoStep: true });
  }
});
