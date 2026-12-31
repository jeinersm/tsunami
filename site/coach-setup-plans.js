// @ts-check
// Coach Setup: who pays what. Tiers, memberships and discount codes.
import { GRANT_REASONS, grantReasonField } from "./coach-members.js?v=__BUILD__";
import { showProblem } from "./problems.js?v=__BUILD__";
import { client as sb, fn, q, rpc } from "./supabase-client.js?v=__BUILD__";
import {
  explain,
  h,
  money,
  pacificDate,
  planCovers,
  planEvery,
  plural,
  shortDate,
} from "./view-helpers.js?v=__BUILD__";

const CODE_STATUS = {
  live: ["Live", "good"],
  scheduled: ["Not started", "blue"],
  ended: ["Ended", ""],
  used_up: ["Used up", "warn"],
  off: ["Off", ""],
};

export function createSetupPlans({ act, ask, modal, now }) {
  function tierSummary(t) {
    if (!t.can_sign_up) return "Cannot sign up";
    return [
      t.practice_open_hours != null ? "practices open " + t.practice_open_hours + " h before" : "",
      t.event_open_hours != null ? "events open " + t.event_open_hours + " h before" : "",
      t.auto === "drop_in"
        ? "automatic without a membership"
        : t.auto === "member"
        ? "automatic with a membership"
        : "",
    ].filter(Boolean).join(" · ") || "Set by an admin";
  }
  function tiersPanel(tiers) {
    const edit = (t) => {
      const blank = (x) => (x == null ? "" : String(x));
      const v = t
        ? {
          name: t.name,
          note: t.note,
          can: t.can_sign_up,
          po: blank(t.practice_open_hours),
          eo: blank(t.event_open_hours),
          sort: String(t.sort),
        }
        : { name: "", note: "", can: true, po: "", eo: "", sort: String(tiers.length + 1) };
      const inp = (lab, key, type, attrs) =>
        h(
          "label",
          { class: "f" },
          lab,
          h("input", {
            type: type || "text",
            value: v[key],
            id: "tier_" + key,
            oninput: (e) => {
              v[key] = e.target.value;
            },
            ...(attrs || {}),
          }),
        );
      const num = (x) => (String(x).trim() === "" ? null : Math.max(0, Math.round(+x)));
      const close = modal([
        h("h3", { text: t ? "Edit tier" : "Add tier" }),
        inp("Name", "name"),
        inp("What it is for (admins see this)", "note"),
        h(
          "label",
          { class: "check" },
          h("input", {
            type: "checkbox",
            checked: v.can,
            onchange: (e) => {
              v.can = e.target.checked;
            },
          }),
          h("span", { text: "Can sign up" }),
        ),
        h(
          "div",
          { class: "grid2" },
          inp("Practices open (hours before; blank = usual)", "po", "number", { min: 0 }),
          inp("Events open (hours before; blank = the event's time)", "eo", "number", { min: 0 }),
        ),
        t && t.auto
          ? h("p", {
            class: "muted",
            text: t.auto === "member"
              ? "Everyone with a paid membership is on this tier unless an admin sets another. Their included practices come from their membership."
              : "Everyone without a membership is on this tier unless an admin sets another.",
          })
          : null,
        h(
          "div",
          { class: "row end" },
          t && !t.auto
            ? h("button", {
              class: "btn ghost",
              text: "Delete",
              onclick: async () => {
                if (
                  !(await ask(
                    "Delete the " + t.name + " tier?",
                    "Anyone on it goes back to automatic (Member or Drop In).",
                    "Delete",
                    true,
                  ))
                ) return;
                close();
                act(() => q(sb.from("tiers").delete().eq("id", t.id)), "Tier deleted.");
              },
            })
            : null,
          h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
          h("button", {
            class: "btn primary",
            text: "Save",
            onclick: () => {
              const row = {
                name: v.name.trim(),
                note: v.note.trim(),
                can_sign_up: v.can,
                practice_open_hours: num(v.po),
                event_open_hours: num(v.eo),
                sort: +v.sort || 0,
              };
              if (!row.name) {
                showProblem("Give the tier a name.", "Name");
                return;
              }
              close();
              act(
                () => q(t ? sb.from("tiers").update(row).eq("id", t.id) : sb.from("tiers").insert(row)),
                "Tier saved.",
              );
            },
          }),
        ),
      ]);
    };
    return h(
      "section",
      { class: "panel" },
      h("h2", { text: "Tiers" }),
      explain(
        "Set a player's tier on the Members page.",
        "Tiers control who can sign up and who gets early access. They don't change prices.",
      ),
      h(
        "div",
        { class: "list" },
        tiers.map((t) =>
          h(
            "div",
            { class: "li" },
            h(
              "div",
              {},
              h("b", { text: t.name }),
              h("small", { text: tierSummary(t) }),
              t.note ? h("small", { text: t.note }) : null,
            ),
            h("button", { class: "btn sm", text: "Edit", "aria-label": "Edit tier " + t.name, onclick: () => edit(t) }),
          )
        ),
      ),
      h("div", { class: "row" }, h("button", { class: "btn", text: "Add tier", onclick: () => edit(null) })),
    );
  }
  function plansPanel(allPlans) {
    const edit = (pl) => {
      const v = pl
        ? {
          name: pl.name,
          price: String(pl.amount_cents / 100),
          every: String(pl.interval_count),
          unit: pl.interval,
          per: String(pl.practices_per_month),
          days: String(pl.duration_days || ""),
          sort: String(pl.sort),
          active: pl.active,
        }
        : { name: "", price: "", every: "1", unit: "month", per: "8", sort: String(allPlans.length), active: true };
      // One payment for a set number of days, such as Annual. It doesn't renew, so "Billed every" says nothing about it.
      const once = pl?.billing === "once";
      const inp = (label, key, type, attrs) =>
        h(
          "label",
          { class: "f" },
          label,
          h("input", {
            type: type || "text",
            value: v[key],
            oninput: (e) => {
              v[key] = e.target.value;
            },
            ...(attrs || {}),
          }),
        );
      const close = modal([
        h("h3", { text: pl ? "Edit membership" : "Add membership" }),
        inp("Name (e.g. Monthly)", "name"),
        h(
          "div",
          { class: "grid2" },
          inp("Price ($)", "price", "number", { min: 1, step: "1" }),
          inp("Practices per month", "per", "number", { min: 1 }),
        ),
        once ? inp("Lasts (days)", "days", "number", { min: 1, step: "1" }) : h(
          "div",
          { class: "grid2" },
          inp("Billed every", "every", "number", { min: 1 }),
          h(
            "label",
            { class: "f" },
            "Unit",
            h("select", {
              onchange: (e) => {
                v.unit = e.target.value;
              },
            }, ["month", "year"].map((u) => h("option", { value: u, text: u, selected: v.unit === u }))),
          ),
        ),
        h(
          "label",
          { class: "check" },
          h("input", {
            type: "checkbox",
            checked: v.active,
            onchange: (e) => {
              v.active = e.target.checked;
            },
          }),
          h("span", { text: "On sale" }),
        ),
        h("p", {
          class: "muted",
          text:
            "A price change applies to new members. Existing members keep the price they signed up at until they change plans.",
        }),
        h(
          "div",
          { class: "row end" },
          h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
          h("button", {
            class: "btn primary",
            text: "Save",
            onclick: () => {
              const row = {
                name: v.name.trim(),
                amount_cents: Math.round(+v.price * 100),
                ...(once
                  ? { duration_days: Math.round(+v.days) }
                  : { interval: v.unit, interval_count: Math.max(1, +v.every || 1) }),
                practices_per_month: Math.max(1, +v.per || 1),
                sort: +v.sort || 0,
                active: v.active,
              };
              if (!row.name || !(row.amount_cents > 0)) {
                showProblem("Add a name and a price.", row.name ? "Price ($)" : "Name (e.g. Monthly)");
                return;
              }
              if (once && !(Math.round(+v.days) > 0)) {
                showProblem("Add how many days it lasts.", "Lasts (days)");
                return;
              }
              close();
              act(
                () => q(pl ? sb.from("plans").update(row).eq("id", pl.id) : sb.from("plans").insert(row)),
                "Membership saved.",
              );
            },
          }),
        ),
      ]);
    };
    return h(
      "section",
      { class: "panel" },
      h("h2", { text: "Memberships" }),
      allPlans.length
        ? h(
          "div",
          { class: "list" },
          allPlans.map((pl) =>
            pl.billing === "coach"
              ? h(
                "div",
                { class: "li" },
                h(
                  "div",
                  {},
                  h("b", { text: pl.name + " · free" }),
                  h("small", {
                    text: "Given by an admin on the Members page · " + planCovers(pl) +
                      ", Olympic Club and bootcamps · not for sale",
                  }),
                ),
              )
              : h(
                "div",
                { class: "li" },
                h(
                  "div",
                  {},
                  h("b", { text: pl.name + " · " + money(pl.amount_cents) }),
                  h("small", { text: planEvery(pl) + " · " + planCovers(pl) + (pl.active ? "" : " · not on sale") }),
                ),
                h("button", {
                  class: "btn sm",
                  text: "Edit",
                  "aria-label": "Edit membership " + pl.name,
                  onclick: () => edit(pl),
                }),
              )
          ),
        )
        : h("div", { class: "empty", text: "No memberships yet." }),
      h("div", { class: "row" }, h("button", { class: "btn", text: "Add membership", onclick: () => edit(null) })),
    );
  }
  /* ----- Discount codes (coaches) ----- */
  function codesAdminPanel(codes, allPlans) {
    const day = (d) => shortDate(Date.parse(d + "T12:00:00"));
    return h(
      "section",
      { class: "panel", id: "codes" },
      h("h2", { text: "Discount codes" }),
      explain(
        "Players add a code on their Account page. They can't see this list.",
        "Codes don't work for Olympic Club. A membership bought with a code is discounted at every renewal until the code ends. After that, the membership stops at the end of its paid period, and the member gets an email 14 days before.",
      ),
      codes.length
        ? h(
          "div",
          { class: "list" },
          codes.map((c) => {
            const [label, tone] = CODE_STATUS[c.status] || [c.status, ""];
            const forWhat = [c.for_practices ? "Drop-in practices" : null, ...(c.plan_names || [])].filter(Boolean)
              .join(", ");
            return h(
              "div",
              { class: "li" },
              h(
                "div",
                {},
                h("b", { text: c.code + " · " + c.percent_off + "% off" }),
                h("small", {
                  text: forWhat + " · " + day(c.starts_on) + (c.ends_on ? " to " + day(c.ends_on) : ", no end date"),
                }),
                h("small", {
                  text: "Used " + c.uses + (c.max_uses ? " of " + c.max_uses : "") + " (" +
                    plural(c.drop_in_uses, "drop-in") + ", " + plural(c.membership_uses, "membership") + ")" +
                    " · " + plural(c.saved_by, "player") + " added it" + (c.memberships_on_it
                      ? " · " + plural(c.memberships_on_it, "membership") + " renewing with it"
                      : "") +
                    (c.grant_reason
                      ? " · " + GRANT_REASONS.find(([key]) => key === c.grant_reason)[1]
                      : "") +
                    (c.note ? " · " + c.note : ""),
                }),
              ),
              h(
                "div",
                { class: "row" },
                h("span", { class: "chip " + tone, text: label }),
                h("button", {
                  class: "btn sm ghost",
                  text: "Edit",
                  "aria-label": "Edit code " + c.code,
                  onclick: () => codeForm(c, allPlans),
                }),
              ),
            );
          }),
        )
        : h("p", { class: "muted", text: "No codes yet." }),
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn", text: "New code", onclick: () => codeForm(null, allPlans) }),
      ),
    );
  }
  function codeForm(c, allPlans) {
    const plans = allPlans.filter((pl) => pl.billing !== "coach");
    const v = {
      code: c ? c.code : "",
      pct: c ? String(c.percent_off) : "50",
      starts: c ? c.starts_on : pacificDate(now()),
      ends: c && c.ends_on ? c.ends_on : "",
      max: c && c.max_uses ? String(c.max_uses) : "",
      practices: c ? c.for_practices : true,
      plans: new Set(c ? c.plan_ids : []),
      active: c ? c.active : true,
      note: c ? c.note : "",
      reason: (c && c.grant_reason) || "",
    };
    const used = c && c.uses > 0;
    const inp = (lab, key, attrs) =>
      h(
        "label",
        { class: "f" },
        lab,
        h("input", {
          value: v[key],
          oninput: (e) => {
            v[key] = e.target.value;
          },
          ...attrs,
        }),
      );
    const close = modal([
      h("h3", { text: c ? "Edit " + c.code : "New discount code" }),
      used
        ? h("p", {
          class: "muted",
          text:
            "People have used this code, so you can't change its name, discount or what it's for. You can change its dates, limit and note, or turn it off.",
        })
        : null,
      h(
        "div",
        { class: "grid2" },
        inp("Code", "code", { id: "cd_code", autocapitalize: "characters", disabled: used }),
        inp("Discount (% off, 1 to 99)", "pct", { id: "cd_pct", type: "number", min: 1, max: 99, disabled: used }),
      ),
      h(
        "div",
        { class: "grid2" },
        inp("First day it can be used", "starts", { id: "cd_starts", type: "date" }),
        inp("Last day (blank = no end)", "ends", { id: "cd_ends", type: "date" }),
      ),
      inp("Usage limit (blank = no limit)", "max", { id: "cd_max", type: "number", min: 1 }),
      h(
        "fieldset",
        { class: "multi" },
        h("legend", { text: "What it is for" }),
        h(
          "label",
          { class: "choice" },
          h("input", {
            type: "checkbox",
            id: "cd_practices",
            checked: v.practices,
            disabled: used,
            onchange: (e) => {
              v.practices = e.target.checked;
            },
          }),
          " Drop-in practices",
        ),
        plans.map((pl) =>
          h(
            "label",
            { class: "choice" },
            h("input", {
              type: "checkbox",
              checked: v.plans.has(pl.id),
              disabled: used,
              onchange: (e) => {
                e.target.checked ? v.plans.add(pl.id) : v.plans.delete(pl.id);
              },
            }),
            " " + pl.name + " membership",
          )
        ),
      ),
      inp("Note for admins (who it is for)", "note", { id: "cd_note" }),
      grantReasonField(v.reason, (x) => {
        v.reason = x;
      }, "cd_reason"),
      h(
        "label",
        { class: "choice" },
        h("input", {
          type: "checkbox",
          id: "cd_active",
          checked: v.active,
          onchange: (e) => {
            v.active = e.target.checked;
          },
        }),
        " On (turn off to end it now)",
      ),
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
        h("button", {
          class: "btn primary",
          text: "Save code",
          onclick: () => {
            close();
            act(async () => {
              await rpc("coach_save_discount_code", {
                p_id: c ? c.id : null,
                p_code: v.code,
                p_percent: Math.round(+v.pct || 0),
                p_starts: v.starts || null,
                p_ends: v.ends || null,
                p_max_uses: v.max ? Math.round(+v.max) : null,
                p_practices: !!v.practices,
                p_plans: [...v.plans],
                p_active: !!v.active,
                p_note: v.note,
                p_grant_reason: v.reason,
              });
              // Memberships bought with a code that has now ended must stop renewing; Stripe is told here.
              return (await fn("discount-sync", {})) || {};
            }, (r) =>
              "Saved " + v.code.trim().toUpperCase() + "." + (r.ended
                ? " " + plural(r.ended, "membership") +
                  " bought with it will end at the end of the paid period; the members are emailed 14 days before."
                : "") +
              (r.resumed ? " " + plural(r.resumed, "membership") + " will renew again." : ""));
          },
        }),
      ),
    ]);
  }

  return { tiersPanel, plansPanel, codesAdminPanel };
}
