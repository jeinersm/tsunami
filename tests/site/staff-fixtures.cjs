// What the browser tests load for an admin, for a coach who takes attendance only, and for check-in.
const { fixtures, OTHER, practice, signup } = require("./fixtures.cjs");

const coachFixtures = (over = {}) => {
  const fx = fixtures(over);
  fx.tables.profiles[0].role = "admin";
  fx.tables.profiles.push({
    id: OTHER,
    email: "alex@example.test",
    first_name: "Alex",
    last_name: "Park",
    phone: "415-555-0199",
    usaw_number: "123456",
    usaw_expires: "2027-06-30",
    birthday: null,
    emergency_name: "Sam Park",
    emergency_relationship: "spouse",
    emergency_phone: "415-555-0111",
    code_of_conduct_at: null,
    role: "player",
    stripe_customer_id: null,
    created_at: "2026-02-01T00:00:00Z",
  });
  fx.tables.signups = [
    signup("s-c1", "p-open", {
      user_id: OTHER,
      status: "confirmed",
      paid_via: "stripe",
      stripe_payment_intent: "pi_x",
    }),
    signup("s-c2", "p-open", { user_id: "u-pay", status: "pending" }),
    signup("s-c3", "p-open", {
      user_id: "u-wait",
      status: "waitlist",
      hold_expires_at: null,
    }),
    ...(over.coachSignups || []),
  ];
  return fx;
};
// A coach who takes attendance only (migration 024).
const coachOnly = () => {
  const fx = fixtures({
    tables: { practices: [practice("p-open", 2), practice("p-done", -1)] },
  });
  fx.tables.profiles[0].role = "coach";
  const row = (id, practice_id, extra) => ({
    signup_id: id,
    practice_id,
    user_id: OTHER,
    first_name: "Alex",
    last_name: "Park",
    pronouns: "they/them",
    role: "field",
    status: "confirmed",
    place: null,
    paid_via: "membership",
    owes_cents: null,
    no_show: false,
    created_at: "2026-12-01T00:00:00Z",
    phone: "415-555-0199",
    emergency_name: "Sam Park",
    emergency_relationship: "spouse",
    emergency_phone: "415-555-0111",
    emergency_note: "Knows me as Al",
    medical_notes: "Asthma: inhaler in bag",
    usaw_expires: "2027-06-30",
    warning: null,
    no_shows: 0,
    email: "alex@example.test",
    allergies: "Peanuts",
    staff_note: "Prefers goalie\nFrom TeamUp: Bad shoulder",
    ...extra,
  });
  fx.staffRoster = [row("r-1", "p-open"), row("r-2", "p-done")];
  return fx;
};
// Times in minutes from now, and a practice starting then with people to check in.
const at = (min) => new Date(Date.now() + min * 6e4).toISOString();
const checkinFx = (startMin) => {
  const fx = coachOnly(), [alex] = fx.staffRoster;
  fx.tables.practices.push(
    practice("p-now", 0, {
      starts_at: at(startMin),
      ends_at: at(startMin + 120),
      opens_at: at(-7 * 1440),
      cancel_by: at(startMin - 120),
      team_colors: ["blue", "white", "orange", "brown"],
    }),
  );
  const more = {
    practice_id: "p-now",
    checked_in_at: null,
    team: null,
    walk_in: false,
    cohort: null,
    birthday_days: null,
  };
  fx.staffRoster.push({ ...alex, ...more, signup_id: "r-now" }, {
    ...alex,
    ...more,
    signup_id: "r-goalie",
    user_id: "u-gale",
    first_name: "Gale",
    last_name: "Rivera",
    pronouns: null,
    role: "goalie",
    medical_notes: null,
  });
  fx.findPlayers = [{
    id: "u-lee",
    first_name: "Lee",
    last_name: "Walker",
    pronouns: "he/him",
  }];
  fx.addResult = {
    signup_id: "s-added",
    via: "owe",
    amount: 1500,
    name: "Lee Walker",
    card_ok: false,
  };
  return fx;
};
// Rows of the Members list.
const member = (id, first, last, extra) => ({
  id,
  email: first.toLowerCase() + "@example.test",
  first_name: first,
  last_name: last,
  role: "player",
  phone: null,
  usaw_number: null,
  usaw_expires: null,
  birthday: null,
  age_dec31: null,
  emergency_name: null,
  emergency_relationship: null,
  emergency_phone: null,
  created_at: "2026-03-01T00:00:00Z",
  tier_id: "t-drop",
  tier_name: "Drop In",
  tier_set: false,
  tier_until: null,
  tier_note: "",
  can_sign_up: true,
  membership_status: null,
  membership_plan: null,
  membership_renews: null,
  agreements_ok: true,
  sign_in: "email",
  practices: 0,
  cancels: 0,
  late_cancels: 0,
  no_shows: 0,
  last_practice: null,
  gender: null,
  pronouns: null,
  address_line1: null,
  address_line2: null,
  city: null,
  region: null,
  postcode: null,
  country: null,
  marketing_preference: null,
  medical_notes: null,
  profile_confirmed_at: "2026-12-02T00:00:00Z",
  membership_covers: false,
  membership_ends: false,
  membership_source: null,
  membership_note: null,
  complimentary: false,
  credits_left: 0,
  usaw_status: null,
  usaw_status_as_of: null,
  usaw_choice_pending: false,
  usaw_choice_count: null,
  ...extra,
});
const members = [
  member(OTHER, "Alex", "Park", {
    phone: "415-555-0199",
    usaw_number: "123456",
    usaw_expires: "2027-06-30",
    birthday: "1990-05-04",
    age_dec31: 36,
    emergency_name: "Sam Park",
    emergency_note: "Knows me as Al",
    sign_in: "google",
    practices: 9,
    cancels: 2,
    late_cancels: 1,
    no_shows: 1,
    pronouns: "they/them",
    gender: "Non-binary, Genderqueer",
    address_line1: "1 Main St",
    city: "San Francisco",
    region: "CA",
    postcode: "94110",
    country: "United States",
    medical_notes: "Asthma: inhaler in bag",
    credits_left: 2,
  }),
  member("33333333-0000-0000-0000-000000000003", "Blair", "Chen", {
    agreements_ok: false,
    tier_id: "t-member",
    tier_name: "Member",
    membership_status: "active",
    membership_plan: "Monthly",
    membership_covers: true,
    membership_source: "teamup",
    membership_renews: "2027-01-19T08:00:00Z",
    membership_ends: true,
  }),
  member("44444444-0000-0000-0000-000000000004", "Casey", "Ng", {
    complimentary: true,
    membership_covers: true,
    membership_plan: "Complimentary",
    membership_status: "active",
    membership_source: "coach",
  }),
];
module.exports = { at, checkinFx, coachFixtures, coachOnly, member, members };
