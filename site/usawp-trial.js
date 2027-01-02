// @ts-check
// Which USA Water Polo membership someone needs before they play. The free trial lasts two weeks and is for people who
// have never had a membership, once for each person (James, January 2, 2027; the page below says "One-Time Use").
import { h } from "./view-helpers.js?v=__BUILD__";
import { cite } from "./sources.js?v=__BUILD__";

const PAGE = "https://usawaterpolo.org/sports/2026/1/21/athlete-membership.aspx";

/** @param {string} add where a member's number and expiration date go, as a whole sentence */
export const whichMembership = (add = "Add its number and expiration date to your account.") =>
  h(
    "div",
    { id: "usaw-which" },
    h(
      "ul",
      {},
      h("li", {}, h("b", { text: "You already have a membership: " }), add),
      h(
        "li",
        {},
        h("b", { text: "You've never had one: " }),
        "You can start with a free 14-day trial. Sign up for it at least two days before your first practice.",
      ),
      h(
        "li",
        {},
        h("b", { text: "You've used the trial, or your membership ran out: " }),
        "You'll need to ",
        h("a", { href: PAGE, target: "_blank", rel: "noopener noreferrer", text: "buy a membership" }),
        ". Each person can only use the trial once.",
      ),
    ),
    h("p", {}, cite("USA Water Polo, Athlete Membership", PAGE)),
  );
