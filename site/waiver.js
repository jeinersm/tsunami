// @ts-check
// The injury and liability waiver on the Account page (20270107190000). It shows only once an admin has published one in
// Setup, Agreements. The whole text is open on the page, and the player types their name to sign.
import { client as sb, q, rpc } from "./supabase-client.js?v=__BUILD__";
import { agreementName, downloadCsv, F, h, ms } from "./view-helpers.js?v=__BUILD__";

// Blank lines separate the paragraphs. A short line with no period at the end is a heading.
/** @param {string} body */
function waiverText(body) {
  return body.trim().split(/\n\s*\n/).map((part) =>
    /[.:!?"]$/.test(part.trim()) || part.length > 60 ? h("p", { text: part.trim() }) : h("h4", { text: part.trim() })
  );
}

/**
 * @param {any} a the published waiver
 * @param {any} done the player's signature date and version, if they have signed
 * @param {{ draft: { name: string, ticks: Set<number> }, primary: boolean, act: Function, onSigned: (at: any) => void }} o
 */
export function waiverRow(a, done, { draft, primary, act, onSigned }) {
  const text = h("div", { class: "waiver-text" }, waiverText(a.body));
  const title = h("b", { text: agreementName(a) + " · version " + a.version });
  if (done) {
    return h(
      "div",
      { class: "li agree" },
      h(
        "div",
        {},
        title,
        h("small", { class: "muted", text: "We emailed you a copy when you signed." }),
        h(
          "details",
          {},
          h("summary", {}, "Read it here", h("span", { class: "sr", text: ": " + agreementName(a) })),
          text,
          h("ul", {}, a.statements.map((x) => h("li", { text: x }))),
        ),
      ),
      h("span", {
        class: "chip good",
        text: "Signed " + F(ms(done.accepted_at), { month: "short", day: "numeric", year: "numeric" }),
      }),
    );
  }
  const ready = () => draft.ticks.size >= a.statements.length && draft.name.trim().length > 1;
  const sign = h("button", {
    class: "btn" + (primary ? " primary" : ""),
    disabled: !ready(),
    text: "Sign the waiver",
    onclick: () =>
      act(async () => {
        await rpc("sign_waiver", {
          p_agreement: a.id,
          p_checked: a.statements.map((_, i) => i + 1),
          p_name: draft.name,
        });
        onSigned({ accepted_at: new Date().toISOString(), accepted_version: a.version, on_trial: null });
      }, "Signed. We're emailing you a copy."),
  });
  return h(
    "div",
    { class: "li waiver" },
    title,
    text,
    h(
      "div",
      { class: "statements" },
      a.statements.map((x, i) =>
        h(
          "label",
          { class: "check" },
          h("input", {
            type: "checkbox",
            checked: draft.ticks.has(i),
            onchange: (e) => {
              if (e.target.checked) draft.ticks.add(i);
              else draft.ticks.delete(i);
              sign.disabled = !ready();
            },
          }),
          h("span", { text: x }),
        )
      ),
    ),
    h(
      "label",
      { class: "f" },
      "Type your name to sign",
      h("input", {
        id: "waiver_name",
        autocomplete: "name",
        maxlength: 120,
        value: draft.name,
        oninput: (e) => {
          draft.name = e.target.value;
          sign.disabled = !ready();
        },
      }),
      h("small", { class: "muted", text: "Use the name you go by. It doesn't have to be your legal name." }),
    ),
    h("div", { class: "row end" }, sign),
  );
}

// Everyone who signed, for the club's records: Setup, Agreements. Accounts that closed are in it too.
export async function downloadSignatures() {
  const rows = [];
  for (let from = 0; rows.length === from; from += 1000) {
    rows.push(
      ...await q(
        sb.from("waiver_signatures").select(
          "signed_name, signed_at, user_id, agreements(version), profiles(first_name, last_name, email)",
        ).order("signed_at").order("user_id").range(from, from + 999),
      ),
    );
  }
  downloadCsv(
    "waiver-signatures.csv",
    ["Signed as", "Signed at", "Version", "Account name", "Email", "Account"],
    rows.map((r) => [
      r.signed_name,
      r.signed_at,
      r.agreements.version,
      (r.profiles.first_name + " " + r.profiles.last_name).trim(),
      r.profiles.email,
      r.user_id,
    ]),
  );
}
