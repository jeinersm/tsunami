// @ts-check
// Staff add someone to a practice: an invitation before it, or a player who showed up without signing up. Loaded when
// tapped (staff-view.js).
import { copyText, isAdmin, label, modal, S, sessionRevision, toast } from "./app-state.js?v=__BUILD__";
import { similarNote } from "./search-words.js?v=__BUILD__";
import { fn, rpc } from "./supabase-client.js?v=__BUILD__";
import { add, fill, h, money, pacificDate, tournamentDays } from "./view-helpers.js?v=__BUILD__";

export function inviteForm(p, act) {
  const v = { email: "" };
  const close = modal([
    h("h3", { text: "Invite to " + label(p) }),
    h("p", {
      class: "muted",
      text:
        "They can sign up even if this is invite only, limited to certain tiers, or not open to them yet. It does not add spots.",
    }),
    h(
      "label",
      { class: "f" },
      "Their email",
      h("input", {
        type: "email",
        id: "i_email",
        oninput: (e) => {
          v.email = e.target.value;
        },
      }),
    ),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", {
        class: "btn primary",
        text: "Invite",
        onclick: () => {
          act(
            () => rpc("coach_invite", { p_practice: p.id, p_email: v.email }),
            (n) => "Invited " + (n || v.email) + ". They see it next time they open the app.",
            { close },
          );
        },
      }),
    ),
  ]);
}
// A letter for a player visiting from another club: a link with the time, pool, price and who will meet them.
export function visitorLetterForm(p, act) {
  const me = S.me || {};
  const greeter = h("input", { type: "text", maxLength: 80 });
  greeter.value = [me.first_name, me.last_name].filter(Boolean).join(" ");
  const note = h("textarea", { rows: 3, maxLength: 300 });
  const close = modal([
    h("h3", { text: "Letter for a visitor" }),
    h("p", {
      class: "muted",
      text: "Make a link to send to a player visiting from another club. It shows the time, pool, price and what to " +
        "bring for " + label(p) + ". Anyone with the link can read it until a day after practice.",
    }),
    h("label", { class: "f" }, "Who will meet them", greeter),
    h("label", { class: "f" }, "Anything else they should know (optional)", note),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", {
        class: "btn primary",
        text: "Copy the link",
        onclick: () =>
          act(async () => {
            const id = await rpc("staff_write_visitor_letter", {
              p_practice: p.id,
              p_greeter: greeter.value,
              p_note: note.value,
            });
            close();
            const site = (S.settings?.site_url || location.origin).replace(/\/$/, "");
            await copyText(site + "/#visit/" + id, "Link copied. Send it to the visitor.");
          }),
      }),
    ),
  ]);
}
// After the practice, the same link thanks the visitors and can invite their team to a tournament.
export function thankVisitorsForm(p, act) {
  const note = h("textarea", { rows: 3, maxLength: 300 });
  const upcoming = (S.tournaments || []).filter((t) => t.ends_on >= pacificDate(Date.now()));
  const tournament = h(
    "select",
    {},
    h("option", { value: "", text: "No invitation" }),
    upcoming.map((t) => h("option", { value: t.id, text: t.name + ", " + tournamentDays(t) })),
  );
  const close = modal([
    h("h3", { text: "Thank your visitors" }),
    h("p", {
      class: "muted",
      text: "Make a thank-you to send to players who visited " + label(p) + ". If you sent them a letter before " +
        "practice, that link shows the thank-you too. Anyone with the link can read it for 30 days after practice.",
    }),
    h("label", { class: "f" }, "Invite their team to", tournament),
    h("label", { class: "f" }, "A note to them (optional)", note),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", {
        class: "btn primary",
        text: "Copy the link",
        onclick: () =>
          act(async () => {
            const id = await rpc("staff_thank_visitors", {
              p_practice: p.id,
              p_note: note.value,
              p_tournament: tournament.value || null,
            });
            close();
            const site = (S.settings?.site_url || location.origin).replace(/\/$/, "");
            await copyText(site + "/#visit/" + id, "Link copied. Send it to the visitors.");
          }),
      }),
    ),
  ]);
}
// Someone showed up without signing up: once the session has started, a coach adds them. Their membership,
// Complimentary plan or a credit covers it as usual; otherwise the coach says how they pay.
export function addPlayerForm(p, act, addedMessage) {
  const v = { user: null, role: "field", how: "owe" };
  const revision = sessionRevision;
  let timer, searchVersion = 0;
  const results = h("div", { class: "list picks", id: "ap_results", "aria-live": "polite" });
  const picked = h("div", { id: "ap_picked" });
  const cardOpt = h("input", {
    type: "radio",
    name: "ap_how",
    value: "card",
    onchange: () => {
      v.how = "card";
    },
  });
  const cardNote = h("small", { class: "muted" });
  const name = (x) => (x.first_name + " " + x.last_name).trim() || x.email;
  const drawPicked = () => {
    fill(
      picked,
      v.user
        ? h("div", { class: "msg" }, h("b", { text: name(v.user) }), " " + v.user.email)
        : h("small", { class: "muted", text: "Search for the player by name or email." }),
    );
    const card = !!v.user?.card_charge_ok;
    cardOpt.disabled = !card;
    if (!card && v.how === "card") {
      v.how = "owe";
      owe.checked = true;
    }
    cardNote.textContent = v.user && !card ? " (they haven't agreed to card charges yet)" : "";
  };
  const search = (input) => {
    clearTimeout(timer);
    const version = ++searchVersion, query = input.value.trim();
    v.user = null;
    drawPicked();
    fill(results);
    if (query.length < 2) return;
    add(results, h("small", { class: "muted", text: "Searching…" }));
    timer = setTimeout(async () => {
      const found = await rpc("coach_find_walk_in_players", { p_practice: p.id, p_query: query }).catch(() => null);
      if (!results.isConnected || revision !== sessionRevision || version !== searchVersion || !isAdmin()) return;
      if (!found?.length) {
        fill(
          results,
          h("small", {
            class: "muted",
            text: found ? "Nobody matches. They need an account first." : "Could not search for players. Try again.",
          }),
        );
        return;
      }
      fill(
        results,
        similarNote(query, found),
        ...found.map((person) =>
          h(
            "button",
            {
              class: "li pick",
              type: "button",
              onclick: () => {
                v.user = person;
                fill(results);
                drawPicked();
              },
            },
            h("b", { text: name(person) }),
            h("small", { text: " " + person.email }),
          )
        ),
      );
    }, 180);
  };
  const owe = h("input", {
    type: "radio",
    name: "ap_how",
    value: "owe",
    checked: true,
    onchange: () => {
      v.how = "owe";
    },
  });
  const close = modal([
    h("h3", { text: "Add someone to " + label(p) }),
    h("p", {
      class: "muted",
      text:
        "For someone who showed up without signing up. Their membership, Complimentary plan or a credit covers it as usual.",
    }),
    h(
      "label",
      { class: "f" },
      "Player",
      h("input", {
        type: "search",
        id: "ap_search",
        autocomplete: "off",
        maxlength: 254,
        oninput: (e) => search(e.target),
      }),
    ),
    results,
    picked,
    p.goalieCap > 0
      ? h(
        "label",
        { class: "f" },
        "Played as",
        h(
          "select",
          {
            id: "ap_role",
            onchange: (e) => {
              v.role = e.target.value;
            },
          },
          h("option", { value: "field", text: "Field" }),
          h("option", { value: "goalie", text: "Goalie" }),
        ),
      )
      : null,
    h(
      "fieldset",
      { class: "f" },
      h("legend", { text: "If they have to pay " + money(p.fee == null ? (S.settings.drop_in_cents || 0) : p.fee) }),
      h("label", { class: "check" }, owe, h("span", { text: "They owe it: they get a Pay link in the app" })),
      h("label", { class: "check" }, cardOpt, h("span", { text: "Charge their saved card now" }), cardNote),
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "radio",
          name: "ap_how",
          value: "manual",
          onchange: () => {
            v.how = "manual";
          },
        }),
        h("span", { text: "They paid another way (cash, Venmo)" }),
      ),
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "radio",
          name: "ap_how",
          value: "waive",
          onchange: () => {
            v.how = "waive";
          },
        }),
        h("span", { text: "No charge" }),
      ),
    ),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", {
        class: "btn primary",
        text: "Add",
        onclick: () => {
          if (!v.user) {
            toast("Pick the player first.", true);
            return;
          }
          const u = v.user, how = v.how;
          act(
            async () => {
              const r = await rpc("coach_add_player", {
                p_practice: p.id,
                p_user: u.id,
                p_role: v.role,
                p_how: how === "card" ? "owe" : how,
              });
              if (how === "card" && r.via === "owe") {
                try {
                  return { ...r, charged: await fn("charge-saved-card", { signup_id: r.signup_id }) };
                } catch (e) {
                  return { ...r, chargeError: e.message };
                }
              }
              return r;
            },
            (r) => addedMessage(r),
            { close },
          );
        },
      }),
    ),
  ]);
  drawPicked();
}
