// @ts-check
// Membership on the Account page: plans for sale, discount codes, account credit and the bootcamp pack. Prices and terms
// come from the server.
import { creditEntries } from "./history-view.js?v=__BUILD__";
import { fieldError } from "./problems.js?v=__BUILD__";
import { fn, rpc } from "./supabase-client.js?v=__BUILD__";
import {
  dayText,
  explain,
  F,
  h,
  money,
  ms,
  planCovers,
  planEvery,
  plural,
  shortDate,
  upcomingTime,
} from "./view-helpers.js?v=__BUILD__";

// ui() is the Account page's state (account.js), which starts again when someone else signs in.
export function createAccountMembership({ act, ui, isBusy, leaveFor }) {
  const openBilling = () =>
    act(
      async () => {
        const { url } = await fn("billing-portal", {});
        return leaveFor(url);
      },
      null,
      { doing: "Opening billing…" },
    );
  /* ----- Discount codes (players) ----- */
  function codeWhat(c) {
    const what = [
      c.for_practices ? "drop-in practices" : null,
      (c.plans || []).length
        ? (c.plans || []).join(", ") + " membership" + ((c.plans || []).length > 1 ? "s" : "")
        : null,
    ].filter(Boolean).join(" and ");
    return c.percent_off + "% off " + what;
  }
  function codeState(c) {
    if (c.ended) return "This code has ended.";
    if (c.used_up) return "This code has been used up.";
    if (!c.live) return "Starts " + shortDate(Date.parse(c.starts_on + "T12:00:00")) + ".";
    return c.ends_on ? "Until " + shortDate(Date.parse(c.ends_on + "T12:00:00")) + "." : "No end date.";
  }
  async function addCode(text) {
    const r = await rpc("set_my_discount_code", { p_code: text });
    if (!r || !r.ok) {
      throw fieldError(
        (r && r.message) || "That code didn't work. Check the spelling, or contact the board.",
        "code_input",
      );
    }
    ui().codeText = "";
    return "Code " + r.code.code + " added: " + codeWhat(r.code) + ".";
  }
  function codePanel(c) {
    if (c) {
      return h(
        "div",
        { class: "codebox", id: "my-code" },
        h(
          "div",
          {},
          h("b", { text: "Discount code " + c.code }),
          h("small", { text: codeWhat(c) + ". " + codeState(c) }),
        ),
        h("button", {
          class: "btn sm ghost",
          text: "Remove",
          "aria-label": "Remove discount code " + c.code,
          onclick: () => act(() => rpc("clear_my_discount_code"), "Code removed. You can add another any time."),
        }),
      );
    }
    const v = { code: ui().codeText || "" }; // kept, so a code that was refused can be corrected
    return h(
      "details",
      {
        class: "codebox",
        id: "my-code",
        open: !!ui().codeOpen,
        ontoggle: (e) => {
          ui().codeOpen = e.target.open;
        },
      },
      h("summary", { text: "Have a discount code?" }),
      h(
        "div",
        { class: "row" },
        h("input", {
          id: "code_input",
          "aria-label": "Discount code",
          autocomplete: "off",
          autocapitalize: "characters",
          value: v.code,
          oninput: (e) => {
            v.code = ui().codeText = e.target.value;
          },
        }),
        h("button", {
          class: "btn sm",
          text: "Add",
          "aria-label": "Add discount code",
          onclick: () => act(() => addCode(v.code), (x) => x),
        }),
      ),
    );
  }
  // Where to ask for a scholarship or a reduced membership, beside the discount code (aidEmail is null when off).
  function aidNote(email) {
    if (!email) return null;
    return h(
      "p",
      { class: "muted", id: "financial-aid" },
      "The club has scholarships and reduced memberships for players who are in school or have financial hardship. To ask, email ",
      h("a", { href: "mailto:" + email + "?subject=" + encodeURIComponent("Financial aid"), text: email }),
      ".",
    );
  }
  // Memberships a player can buy: Complimentary is only given by coaches.
  function planCards(plans, terms, now) {
    return h(
      "div",
      { class: "plans" },
      plans.map((pl) => {
        const t = terms[pl.id] || {}, later = t.starts_at && ms(t.starts_at) > now;
        return h(
          "div",
          { class: "plan" },
          h("span", { class: "eyebrow", text: pl.name }),
          h("b", { text: money(t.code ? t.amount_cents : pl.amount_cents) }),
          t.code
            ? h("small", {
              class: "code-on",
              text: "With your code " + t.code + " (" + t.percent_off + "% off " + money(pl.amount_cents) + ")" +
                (pl.billing === "once" ? "" : ", on every renewal while the code lasts"),
            })
            : null,
          h("small", { text: planEvery(pl) + " · " + planCovers(pl) }),
          t.code_note ? h("small", { class: "muted", text: t.code_note }) : null,
          later
            ? h("small", {
              text: "Starts " + shortDate(ms(t.starts_at)) + ", when your current membership ends" +
                (pl.billing === "once" ? "" : ". You're first charged then"),
            })
            : null,
          t.problem ? h("small", { class: "muted", text: t.problem }) : null,
          h("button", {
            class: "btn sm",
            disabled: !!t.problem,
            text: later ? "Renew" : "Join",
            "aria-label": (later ? "Renew " : "Join ") + pl.name,
            onclick: () =>
              act(
                async () => {
                  const { url } = await fn("create-checkout", { plan_id: pl.id });
                  return leaveFor(url);
                },
                null,
                { doing: "Opening secure checkout…" },
              ),
          }),
        );
      }),
    );
  }
  function membershipPanel({ me, membership, tiers, myCode, aidEmail, now, teamup: there }, { plans, terms }) {
    const m = membership || {};
    // there: memberships are sold in TeamUp right now.
    const forSale = there ? [] : plans.filter((pl) => pl.billing !== "coach");
    const kids = [h("h2", { text: "Membership" })];
    const tier = tiers.find((t) => t.name === m.tier);
    if (tier && !tier.can_sign_up) {
      kids.push(
        h("div", {
          class: "banner bad",
          text: "You can't sign up right now. Contact the board for help.",
        }),
      );
    }
    const comp = m.billing === "coach";
    if (m.bank_failed) {
      kids.push(
        h("div", {
          class: "banner bad",
          text: "The bank payment for your " + (m.bank_failed.plan || "") +
            " membership didn't go through, so it hasn't started. Buy it again below with a card or another bank account.",
        }),
      );
    }
    if (m.active) {
      const used = m.used || 0, allow = m.allowance || 0;
      const date = (x) => F(ms(x), { month: "short", day: "numeric", year: "numeric" });
      const how = comp
        ? "Complimentary: practices, Olympic Club and bootcamps are free for you."
        : m.source === "teamup"
        ? "Carried over from TeamUp" + (m.renews ? " · ends " + date(m.renews) : "")
        : m.source === "once"
        ? "Paid once" + (m.renews ? " · ends " + date(m.renews) : "")
        : (m.ends ? "Ends " : "Renews ") + (m.renews ? date(m.renews) : "");
      kids.push(h("p", { class: "sub" }, h("b", { text: m.plan || "Membership" }), " · " + how));
      if (m.pause) {
        const days = Math.round((Date.parse(m.pause.ends_on) - Date.parse(m.pause.starts_on)) / 864e5) + 1;
        kids.push(
          h("div", {
            class: "banner",
            text: (m.pause.now
              ? "Paused until " + dayText(m.pause.ends_on)
              : "Paused " + dayText(m.pause.starts_on) + " to " + dayText(m.pause.ends_on)) +
              ". Practices on those days aren't covered, and your renewal moved " + plural(days, "day") + " later.",
          }),
        );
      }
      if (m.status === "past_due") {
        kids.push(
          h("div", {
            class: "banner bad",
            text:
              "Your last payment didn't go through. Stripe will try again, but your membership only covers practices until " +
              (m.covered_until ? upcomingTime(ms(m.covered_until), now) : "tomorrow") +
              " unless a payment goes through. Open Manage billing to update your card or bank account.",
          }),
        );
      }
      if (!m.unlimited && !comp) {
        kids.push(
          h(
            "div",
            {},
            h("b", { text: used + " of " + allow + " practices used this month" }),
            h(
              "div",
              { class: "meter", "aria-hidden": "true" },
              h("i", { style: "width:" + (allow ? Math.min(100, used / allow * 100) : 0) + "%" }),
            ),
          ),
          explain(
            "After " + allow + " practices in a calendar month, you pay the drop-in price.",
            "If you cancel in time, you get the practice back. A late cancel still counts as one of your practices. Events, Olympic Club and bootcamps are paid separately.",
          ),
        );
      }
      // Also with Annual: an old monthly subscription may still be in Stripe's billing page.
      if (m.stripe || (!comp && me?.stripe_customer_id)) {
        kids.push(
          h("div", { class: "row end" }, h("button", { class: "btn", text: "Manage billing", onclick: openBilling })),
        );
      }
      // A membership that does not renew by itself (TeamUp, the annual plan): renew now, starting when it ends.
      if (!comp && !(m.stripe && !m.ends) && forSale.length) {
        kids.push(
          explain(
            "You can renew any time.",
            "Your new membership starts when this one ends.",
          ),
          planCards(forSale, terms, now),
        );
      }
    } else {
      if (m.status === "past_due" && m.stripe) {
        kids.push(
          h("div", {
            class: "banner bad",
            text:
              "Your membership payment didn't go through, so your membership isn't covering practices right now. Open Manage billing to update your card or bank account. Stripe will also try again. Your membership covers practices again once a payment goes through.",
          }),
        );
      } else if (m.status && m.status !== "canceled" && m.stripe) {
        kids.push(
          h("div", {
            class: "banner",
            text: "Your membership is " + m.status.replace(/_/g, " ") + ". Open Manage billing to fix your payment.",
          }),
        );
      }
      kids.push(
        there ? null : forSale.length
          ? explain(
            "Covers your practices while it is active.",
            "Bank transfer (ACH) is offered first because it costs the team far less in fees.",
          )
          : h("p", { class: "sub", text: "Memberships are not on sale yet." }),
      );
      if (forSale.length) kids.push(planCards(forSale, terms, now));
      if (me?.stripe_customer_id) {
        kids.push(
          h(
            "div",
            { class: "row end" },
            h("button", { class: "btn sm ghost", text: "Manage billing", onclick: openBilling }),
          ),
        );
      }
    }
    const credits = m.credits || [];
    if (credits.length) {
      const kindsText = (k) =>
        k.map((
          x,
        ) => ({ practice: "practices", bootcamp: "bootcamps", olympic_club: "Olympic Club", event: "events" }[x] || x))
          .join(", ");
      kids.push(
        h(
          "div",
          { class: "list" },
          credits.map((c) =>
            h(
              "div",
              { class: "li" },
              h(
                "div",
                {},
                h("b", { text: plural(c.left, "credit") + " for " + kindsText(c.kinds) }),
                h("small", { text: (c.note || "") + (c.expires_on ? " · use by " + c.expires_on : "") }),
              ),
            )
          ),
        ),
      );
    }
    if (there && !comp && !(m.stripe && m.active && !m.ends)) kids.push(there.plans());
    if (m.billing !== "coach") kids.push(there ? null : codePanel(myCode), aidNote(aidEmail));
    return h("section", { class: "panel", id: "membership" }, kids);
  }
  function creditPanel(c) {
    if (!c || (!c.balance && !c.entries.length && !c.teamup_cents)) return null;
    return h(
      "section",
      { class: "panel", id: "account-credit" },
      h("h2", { text: "Account credit" }),
      h(
        "p",
        { class: "credit-bal" },
        h("b", { text: money(c.balance) }),
        " to spend. It pays for practices before your card does.",
      ),
      c.teamup_cents ? h("p", { class: "muted", text: money(c.teamup_cents) + " carried over from TeamUp." }) : null,
      c.entries.length ? creditEntries(c) : null,
    );
  }
  // 031: the bootcamp pack, while it is on sale and they don't have this bootcamp's pack yet. Account credit pays
  // first.
  function packPanel(k, credit) {
    if (!k || !k.on_sale || k.problem) return null;
    return h(
      "section",
      { class: "panel", id: "bootcamp-pack" },
      h("h2", { text: k.bootcamp ? k.bootcamp + " bootcamp pack" : "Bootcamp pack" }),
      h("p", {
        text: k.sessions + " bootcamp sessions for " + money(k.price_cents) +
          ". They never expire.",
      }),
      h("p", { class: "muted", text: "One pack per person per bootcamp." }),
      credit && credit.balance > 0 ? h("p", { class: "muted", text: "Your account credit pays first." }) : null,
      h("button", {
        class: "btn",
        disabled: isBusy(),
        text: "Buy the pack",
        onclick: () =>
          act(async () => {
            const r = await fn("create-checkout", { pack: true });
            if (r.paid) {
              return "Paid from your account credit. Your " + k.sessions + " bootcamp sessions are on your account.";
            }
            return leaveFor(r.url);
          }, (x) =>
            x, {
            doing: credit?.balance >= k.price_cents ? "Paying with your credit…" : "Opening secure checkout…",
          }),
      }),
    );
  }

  return { membershipPanel, creditPanel, packPanel };
}
