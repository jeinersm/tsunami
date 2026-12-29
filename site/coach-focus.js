// @ts-check
// Coach tools, Practices: what the club works on each month. Players with a spot see it on the practice card.
import { client as sb, q, rpc } from "./supabase-client.js?v=__BUILD__";
import { h, pacificDate } from "./view-helpers.js?v=__BUILD__";

export async function openFocus({ act, modal, now }) {
  const saved = Object.fromEntries((await q(sb.from("monthly_focus").select("*"))).map((r) => [r.month, r.focus]));
  const [year, month] = pacificDate(now).split("-").map(Number);
  const months = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(year, month - 1 + i, 1)));
  const key = (d) => d.toISOString().slice(0, 10);
  const name = (d) => d.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const words = h("textarea", { id: "focus_text", maxlength: 200, text: saved[key(months[0])] || "" });
  const pick = h(
    "select",
    {
      id: "focus_month",
      onchange: () => {
        words.value = saved[pick.value] || "";
      },
    },
    months.map((d) => h("option", { value: key(d), text: name(d) })),
  );
  const close = modal([
    h("h3", { text: "Monthly focus" }),
    h("p", { class: "muted", text: "Players with a spot see this on their practice. Leave it blank to clear it." }),
    h("label", { class: "f" }, "Month", pick),
    h("label", { class: "f" }, "What we're working on", words),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", {
        class: "btn primary",
        text: "Save focus",
        onclick: () => {
          const args = { p_month: pick.value, p_focus: words.value };
          close();
          act(() => rpc("coach_set_monthly_focus", args), "Monthly focus saved.");
        },
      }),
    ),
  ]);
}
