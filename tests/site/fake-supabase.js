// A stand-in for supabase-js used only by tests/site/smoke.cjs. It serves window.__FIXTURES from memory and records
// every table, column, filter, RPC and Edge Function call in window.__CALLS, so the test can check them against the
// real database schema afterwards.
(() => {
  const F = window.__FIXTURES;
  const calls = (window.__CALLS = []);
  // Report each call to the test process too, so calls made just before a redirect to Stripe are not lost.
  const record = (c) => {
    calls.push(c);
    if (window.__record) window.__record(c);
  };
  const long = window.__long || ((data) => data); // very long names, for the layout checks (layout.cjs)
  const reads = {};
  const heldRpcs = window.__heldRpcs = {};
  window.__releaseRpc = (name) => {
    const callbacks = heldRpcs[name] || [];
    delete heldRpcs[name];
    callbacks.forEach((release) => release());
  };
  const listeners = [];
  let session = F.session || null;

  const matches = (row, f) => {
    const v = row[f.col];
    if (f.op === "eq") return v === f.val;
    if (f.op === "in") return f.val.includes(v);
    if (f.op === "is") return v === f.val;
    if (f.op === "gte") return v >= f.val;
    return true;
  };

  class Query {
    constructor(table) {
      this.t = table;
      this.filters = [];
      this.kind = "select";
      this.cols = "*";
      this.single = false;
    }
    select(cols) {
      if (this.kind === "select") this.cols = cols || "*";
      return this;
    }
    insert(row) {
      this.kind = "insert";
      this.row = row;
      return this;
    }
    update(row) {
      this.kind = "update";
      this.row = row;
      return this;
    }
    delete() {
      this.kind = "delete";
      return this;
    }
    eq(col, val) {
      this.filters.push({ op: "eq", col, val });
      return this;
    }
    in(col, val) {
      this.filters.push({ op: "in", col, val });
      return this;
    }
    is(col, val) {
      this.filters.push({ op: "is", col, val });
      return this;
    }
    gte(col, val) {
      this.filters.push({ op: "gte", col, val });
      return this;
    }
    order(col) {
      this.filters.push({ op: "order", col });
      return this;
    }
    limit() {
      return this;
    }
    range(from, to) {
      this.from = from;
      this.to = to;
      return this;
    }
    maybeSingle() {
      this.single = true;
      return this;
    }
    // F.slowReads (ms): table reads take this long, like a phone network, so a test can act while the page reloads.
    then(ok, bad) {
      const r = this.run();
      const d = this.kind === "select" && F.slowReads;
      if (!d) return Promise.resolve(r).then(ok, bad);
      window.__SLOW_READS = (window.__SLOW_READS || 0) + 1; // still on their way: screens.cjs waits for them
      return new Promise((res) =>
        setTimeout(() => {
          window.__SLOW_READS--;
          res(r);
        }, d)
      ).then(ok, bad);
    }
    run() {
      record({
        type: "table",
        table: this.t,
        kind: this.kind,
        cols: this.cols,
        filters: this.filters.map((f) => f.col),
        row: this.row ? Object.keys(this.row) : [],
      });
      if (this.kind !== "select" && F.writeErrors?.[this.t]) {
        return { data: null, error: { message: F.writeErrors[this.t] } };
      }
      const data = this.t === "agreement_status"
        ? agreementStatus()
        : (F.tables[this.t] = F.tables[this.t] || []);
      if (this.kind === "insert") {
        data.push({ id: "new-" + data.length, ...this.row });
        return { data: null, error: null };
      }
      if (this.kind === "update") {
        data.filter((r) => this.filters.every((f) => matches(r, f))).forEach((
          r,
        ) => Object.assign(r, this.row));
        return { data: null, error: null };
      }
      if (this.kind === "delete") {
        F.tables[this.t] = data.filter((r) =>
          !this.filters.every((f) => matches(r, f))
        );
        return { data: null, error: null };
      }
      if (F.readErrors?.[this.t]) {
        return { data: null, error: { message: F.readErrors[this.t] } };
      }
      reads[this.t] = (reads[this.t] || 0) + 1;
      if (
        F.flip && F.flip.table === this.t && reads[this.t] > F.flip.afterReads
      ) {
        const r = data.find((x) => x.id === F.flip.id);
        if (r) Object.assign(r, F.flip.set);
      }
      const rows = JSON.parse(
        JSON.stringify(
          data.filter((r) => this.filters.every((f) => matches(r, f))),
        ),
      );
      return {
        data: long(
          this.single ? rows[0] || null : page(rows, this.from, this.to),
        ),
        error: null,
      };
    }
  }

  // A place for after practice, with Jamie in or not.
  function afterIn(a, on) {
    const names = a.names &&
      [...a.names.filter((n) => n !== "Jamie R."), ...(on ? ["Jamie R."] : [])];
    return {
      ...a,
      in: on,
      names,
      count: a.count + (on ? 1 : 0) - (a.in ? 1 : 0),
    };
  }
  // Like the agreement_status view: for each player and current agreement, the latest acceptance of a version from
  // counts_from on (fixtures may list earlier versions in an agreements table).
  function agreementStatus() {
    const current = F.tables.current_agreements || [],
      all = [...(F.tables.agreements || []), ...current];
    const best = {};
    for (const x of F.tables.agreement_acceptances || []) {
      const b = all.find((g) => g.id === x.agreement_id);
      if (!b) continue;
      for (
        const a of current.filter((g) =>
          g.kind === b.kind && (g.counts_from ?? g.version) <= b.version &&
          b.version <= g.version
        )
      ) {
        const k = x.user_id + "|" + a.id;
        if (!best[k] || best[k].accepted_version < b.version) {
          best[k] = {
            user_id: x.user_id,
            agreement_id: a.id,
            kind: a.kind,
            accepted_version: b.version,
            accepted_at: x.accepted_at,
            on_trial: x.on_trial ?? null,
          };
        }
      }
    }
    return Object.values(best);
  }
  // Like the real project: at most 1,000 rows per request, so a list that is not read in pages comes back short.
  const page = (rows, from = 0, to = null) =>
    rows.slice(from, Math.min(to == null ? Infinity : to + 1, from + 1000));
  class Rpc {
    constructor(name, args) {
      this.name = name;
      this.args = args || {};
    }
    order() {
      return this;
    }
    range(from, to) {
      this.from = from;
      this.to = to;
      return this;
    }
    then(ok, bad) {
      const result = this.run();
      const pending = F.holdRpc === this.name
        ? new Promise((resolve) =>
          (heldRpcs[this.name] ||= []).push(() => resolve(result))
        )
        // A weak signal takes a moment to fail, long enough for anything that then moves to count as moving by itself.
        : this.name === "staff_check_in" &&
            /Failed to fetch/.test(F.rpcErrors?.[this.name])
        ? new Promise((resolve) => setTimeout(() => resolve(result), 900))
        : Promise.resolve(result);
      return pending.then(ok, bad);
    }
    run() {
      record({
        type: "rpc",
        name: this.name,
        args: Object.keys(this.args),
        values: this.args,
      });
      if (F.rpcErrors?.[this.name]) {
        return { data: null, error: { message: F.rpcErrors[this.name] } };
      }
      const r = rpcs[this.name] ? rpcs[this.name](this.args) : null;
      if (r && r.error) return { data: null, error: r.error };
      const data = Array.isArray(r) ? page(r, this.from, this.to) : r;
      // What the fake answered, copied as it is now, so the test can check its fields against the real function's.
      record({
        type: "rpc_result",
        rpc: this.name,
        data: data == null ? null : JSON.parse(JSON.stringify(data)),
      });
      return { data: long(data), error: null };
    }
  }
  const usawpRefuse = (run) => {
    const { message, status } = F.usawp.refuse;
    F.usawp.refuse = null;
    if (status) run.run.status = status;
    return { error: { message } };
  };
  // Club tools, Club records: a mark on a saved voting list, and the counts the database returns with it.
  const MARKED = "2027-02-28T18:42:00Z";
  const markVoter = (id, changes) => {
    const l = F.votingLists.find((x) => x.members.some((m) => m.id === id));
    Object.assign(l.members.find((m) => m.id === id), changes);
    l.here = l.members.filter((m) => m.can_vote && m.attendance).length;
    l.voted = l.members.filter((m) => m.voted_at).length;
    return { here: l.here, voted: l.voted, quorum: l.quorum };
  };
  const rpcs = {
    my_membership: () => F.membership,
    my_payment_agreement_required: () => F.paymentRequired !== false,
    my_price: (a) =>
      (F.prices && F.prices[a.p_practice]) || { via: "stripe", amount: 1500 },
    practice_card_summaries: (a) =>
      a.p_practices.map((id) => {
        const rows = (F.tables.practice_roster || []).filter((r) =>
          r.practice_id === id
        );
        const counts = F.tables.practice_signup_counts?.find((r) =>
          r.practice_id === id
        );
        const count = (role, waitlist) =>
          rows.filter((r) =>
            r.role === role && (r.status === "waitlist") === waitlist
          ).length;
        return {
          practice_id: id,
          field_taken: count("field", false),
          goalie_taken: count("goalie", false),
          field_waitlist: count("field", true),
          goalie_waitlist: count("goalie", true),
          ...counts,
          preview: rows.filter((r) => r.status !== "waitlist").slice(0, 40).map(
            ({ user_id, display_name }) => ({
              user_id,
              display_name,
            }),
          ),
          my_waitlist_place: rows.find((r) =>
            r.status === "waitlist" && r.user_id === F.signInAs
          )?.place,
          lead_name: null,
          deck_notes: null,
          focus: null,
          hello: F.hellos?.[id] || null,
          ...F.deckInfo?.[id],
        };
      }),
    my_prices: (a) =>
      Object.fromEntries(
        a.p_practices.map((
          id,
        ) => [
          id,
          (F.prices && F.prices[id]) || { via: "stripe", amount: 1500 },
        ]),
      ),
    accept_agreement: (a) => {
      F.checked = a.p_checked;
      F.tables.agreement_acceptances.push({
        user_id: F.signInAs,
        agreement_id: a.p_agreement,
        accepted_at: new Date().toISOString(),
        on_trial: (F.tables.current_agreements.find((g) =>
            g.id === a.p_agreement
          )?.trial_statements || []).length
          ? a.p_on_trial
          : null,
      });
      if (
        F.tables.current_agreements.find((g) => g.id === a.p_agreement)
          ?.kind === "payment"
      ) {
        F.tables.profiles.find((x) => x.id === F.signInAs).card_charge_ok_at =
          new Date().toISOString();
      }
      return null;
    },
    sign_waiver: (a) => {
      F.tables.agreement_acceptances.push({
        user_id: F.signInAs,
        agreement_id: a.p_agreement,
        accepted_at: new Date().toISOString(),
      });
      return null;
    },
    set_my_member_status: (a) => {
      F.tables.profiles.find((x) => x.id === F.signInAs).member_status =
        a.p_status;
      return a.p_status;
    },
    my_profile: () => {
      const me = F.tables.profiles.find((x) => x.id === F.signInAs);
      return me
        ? {
          member_status: "active",
          legal_name: null,
          emergency_note: null,
          first_spot_at: null,
          ...me,
        }
        : null;
    },
    confirm_my_profile: (a) => {
      const missing = [];
      const digits = String(a.p.phone || "").replace(/\D/g, "");
      if (digits.length < 10 || digits.length > 15) {
        missing.push("phone number");
      }
      if (!a.p.usaw_expires) {
        missing.push("USA Water Polo membership expiration date");
      }
      if (missing.length) {
        return {
          error: { message: "Please fill in: " + missing.join(", ") + "." },
        };
      }
      F.saved = a.p;
      const me = F.tables.profiles.find((x) => x.id === F.signInAs);
      Object.assign(me, a.p, {
        profile_confirmed_at: new Date().toISOString(),
      });
      return {
        member_status: "active",
        legal_name: null,
        emergency_note: null,
        first_spot_at: null,
        ...me,
      };
    },
    choose_usawp_membership: (a) => {
      if (!session) return { error: { message: "Sign in first." } };
      const me = F.tables.profiles.find((x) => x.id === F.signInAs);
      if (!me.usaw_choice?.length) {
        return { error: { message: "There is nothing to choose." } };
      }
      const m = me.usaw_choice.find((x) => x.number === a.p_number);
      if (!m) {
        return { error: { message: "That membership is not one of yours." } };
      }
      Object.assign(me, {
        usaw_number: m.number,
        usaw_expires: m.expires,
        usaw_status: m.status,
        birthday: m.birthday || me.birthday,
        usaw_choice: null,
      });
      return {
        member_status: "active",
        legal_name: null,
        emergency_note: null,
        first_spot_at: null,
        ...me,
      };
    },
    my_membership_terms: () => F.terms || {},
    my_teamup_history: () => F.teamup || [],
    my_history: () => F.hist || null,
    my_past_teams: () => F.pastTeams || [],
    coach_member_history: (a) =>
      (F.memberHist && F.memberHist[a.p_user]) ||
      { sessions: [], payments: [], teamup_memberships: [], totals: {} },
    claim_held_spot: (a) => {
      const s = F.tables.signups.find((x) => x.id === a.p_signup);
      Object.assign(s, {
        status: "confirmed",
        paid_via: "membership",
        hold_expires_at: null,
      });
      return s;
    },
    claim_open_spot: (a) => {
      if (F.openSpot?.error) return { error: { message: F.openSpot.error } };
      const s = F.tables.signups.find((x) => x.id === a.p_signup);
      Object.assign(
        s,
        { status: "confirmed", paid_via: "membership" },
        F.openSpot,
      );
      return s;
    },
    set_my_news: ({ p_topic, p_on }) => {
      const me = F.tables.profiles.find((x) => x.id === F.signInAs);
      me.news_about = (me.news_about || []).filter((x) => x !== p_topic).concat(
        p_on ? [p_topic] : [],
      );
      return null;
    },
    set_my_practice_reminder: ({ p_hours }) => {
      F.tables.profiles.find((x) => x.id === F.signInAs)
        .practice_reminder_hours = p_hours;
      return null;
    },
    coach_set_practice_types: ({ p_practice, p_types }) => {
      F.tables.practices.find((x) => x.id === p_practice).types = p_types;
      return null;
    },
    coach_players_without_cohort: () => F.noCohort || { active: 0, names: [] },
    coach_set_cohort_days: (a) => {
      const hit = F.tables.practices.filter((x) =>
        x.kind === "practice" && x.cohort !== a.p_cohort
      );
      for (const x of hit) x.cohort = a.p_cohort;
      return hit.length;
    },
    coach_members: () =>
      (F.members || []).map((m) => ({
        legal_name: null,
        emergency_note: null,
        ...m,
      })),
    coach_set_tier: (a) => {
      const m = (F.members || []).find((x) => x.id === a.p_user);
      const t = F.tables.tiers.find((x) => x.id === a.p_tier);
      if (m) {
        Object.assign(m, {
          tier_id: a.p_tier,
          tier_set: !!t,
          tier_name: t ? t.name : m.tier_name,
          tier_until: a.p_until,
        });
      }
      return null;
    },
    coach_invite: (a) => {
      F.tables.invites.push({
        practice_id: a.p_practice,
        user_id: "22222222-0000-0000-0000-000000000002",
        invited_by: F.signInAs,
      });
      return "Alex Park";
    },
    coach_publish_agreement: (a) => {
      const ag = {
        id: "ag-" + a.p_kind,
        kind: a.p_kind,
        version: 1,
        title: a.p_title,
        body: a.p_body,
        url: a.p_url || null,
        published_at: new Date().toISOString(),
        statements: a.p_statements || [],
        trial_statements: a.p_trial_statements || [],
        counts_from: 1,
      };
      F.tables.current_agreements.push(ag);
      return { ...ag, published_by: F.signInAs };
    },
    coach_edit_agreement: () => null,
    claim_spot: (a) => {
      const s = F.claims[a.p_role];
      if (s.error) return { error: { message: s.error } };
      F.tables.signups.push({ ...s, practice_id: a.p_practice });
      // Like the practice_roster view: confirmed, live holds and the waitlist with its place in line.
      const roster =
        (F.tables.practice_roster = F.tables.practice_roster || []);
      const place = s.status === "waitlist"
        ? roster.filter((r) =>
          r.practice_id === a.p_practice && r.role === s.role &&
          r.status === "waitlist"
        ).length +
          1
        : null;
      roster.push({
        practice_id: a.p_practice,
        user_id: s.user_id,
        role: s.role,
        status: s.status,
        display_name: "Jamie R.",
        place,
        created_at: s.created_at,
      });
      return s;
    },
    // Like the database: the signup with its role switched.
    switch_role: (a) => {
      const s = F.tables.signups.find((x) => x.id === a.p_signup);
      if (!s) return { error: { message: "Signup not found." } };
      s.role = s.role === "goalie" ? "field" : "goalie";
      return s;
    },
    // Like the database: saved for the signed-in player, nothing clears it, and a repeated number is refused.
    save_my_cap_numbers: ({ p_numbers }) => {
      if (new Set(p_numbers).size < p_numbers.length) {
        return {
          error: { message: "Pick a different number for each choice." },
        };
      }
      const saved = p_numbers.length ? p_numbers : null;
      F.tables.profiles.find((x) => x.id === F.signInAs).cap_numbers = saved;
      return saved;
    },
    set_pronouns_shown: ({ p_on }) => {
      F.tables.profiles.find((x) => x.id === F.signInAs).pronouns_shown = p_on;
      return null;
    },
    save_my_drag_name: ({ p_name }) => {
      const saved = p_name.trim().replace(/\s+/g, " ") || null;
      F.tables.profiles.find((x) => x.id === F.signInAs).drag_name = saved;
      return saved;
    },
    coach_mark_paid: () => null,
    coach_set_no_show: (a) => {
      (F.log = F.log || []).push(["no_show", a]);
      const signup = F.tables.signups?.find((s) => s.id === a.p_signup);
      const rosterRow = F.staffRoster?.find((s) => s.signup_id === a.p_signup);
      for (const row of [signup, rosterRow]) if (row) row.no_show = a.p_value;
      return null;
    },
    coach_set_role: () => null,
    staff_attendance_to_confirm: () => F.toConfirm || [],
    staff_confirm_attendance: (a) => {
      (F.log = F.log || []).push(["confirm", a]);
      for (
        const r of (F.staffRoster || []).filter((x) =>
          x.practice_id === a.p_practice && !x.checked_in_at
        )
      ) {
        r.no_show = a.p_no_shows.includes(r.signup_id);
      }
      F.toConfirm = (F.toConfirm || []).filter((x) =>
        x.practice_id !== a.p_practice
      );
      return null;
    },
    coach_usaw_warnings: () => F.usawWarnings || [],
    // Like the database: only the sessions asked for.
    staff_roster: (a) =>
      (F.staffRoster || []).filter((r) =>
        !a.p_practices || a.p_practices.includes(r.practice_id)
      ),
    staff_first_practice_players: (a) =>
      (F.firstPracticePlayers?.[a.p_practice] || []).map((user_id) => ({
        user_id,
      })),
    coach_member_note: (a) =>
      (F.memberNotes && F.memberNotes[a.p_user]) ||
      { note: null, teamup_note: null, allergies: null },
    coach_set_staff_note: (a) => {
      (F.log = F.log || []).push(["staff_note", a]);
      return null;
    },
    staff_check_in: (a) => {
      (F.log = F.log || []).push(["check_in", a]);
      const r = (F.staffRoster || []).find((x) => x.signup_id === a.p_signup);
      if (a.p_here && r?.still_needs?.length && !F.finished) {
        return {
          error: {
            message:
              "Nia New can't get in the water yet. Still needed: their details.",
          },
        };
      }
      const t = a.p_here
        ? (r && r.checked_in_at) || new Date().toISOString()
        : null;
      if (r) r.checked_in_at = t;
      return t;
    },
    coach_set_positions: (a) => {
      (F.log = F.log || []).push(["positions", a]);
      for (
        const r of (F.staffRoster || []).filter((x) => x.user_id === a.p_player)
      ) {
        Object.assign(r, {
          plays_set: a.p_set,
          plays_hole_d: a.p_hole_d,
          lefty: a.p_lefty,
        });
      }
      return null;
    },
    my_positions: () =>
      F.positions ||= {
        set: false,
        hole_d: false,
        lefty: false,
        goal: false,
        welcome: false,
      },
    save_my_positions: (a) => {
      F.positions = {
        set: a.p_set,
        hole_d: a.p_hole_d,
        lefty: a.p_lefty,
        goal: a.p_goal,
        welcome: a.p_welcome,
      };
      return null;
    },
    staff_team_hints: () => F.teamHints || { goal: [], welcome: [], met: [] },
    staff_checkin_code: () => F.checkinCode || "4821",
    staff_set_teams: (a) => {
      (F.log = F.log || []).push(["teams", a]);
      for (const [k, v] of Object.entries(a.p_teams || {})) {
        const r = (F.staffRoster || []).find((x) => x.signup_id === k);
        if (r) r.team = v;
      }
      return Object.keys(a.p_teams || {}).length;
    },
    coach_find_walk_in_players: (a) =>
      (F.tables.profiles || []).filter((x) =>
        !x.closed_at &&
        ((x.first_name + " " + x.last_name).toLowerCase().includes(
          a.p_query.toLowerCase(),
        ) ||
          (x.email || "").toLowerCase().includes(a.p_query.toLowerCase())) &&
        !(F.tables.signups || []).some((s) =>
          s.practice_id === a.p_practice && s.user_id === x.id &&
          s.status === "confirmed"
        )
      )
        .slice(0, 8).map((
          { id, first_name, last_name, email, card_charge_ok_at },
        ) => ({
          id,
          first_name,
          last_name,
          email,
          card_charge_ok: !!card_charge_ok_at,
        })),
    staff_find_players: (a) =>
      (F.findPlayers || []).filter((x) =>
        (x.first_name + " " + x.last_name).toLowerCase().includes(
          String(a.p_query || "").toLowerCase(),
        )
      ),
    self_check_in: (a) => {
      (F.log = F.log || []).push(["self_check_in", a]);
      return new Date().toISOString();
    },
    coach_set_complimentary: (a) => {
      (F.log = F.log || []).push(["comp", a]);
      return null;
    },
    coach_grant_credits: (a) => {
      (F.log = F.log || []).push(["grant", a]);
      return {
        id: "cr-granted",
        grant_reason: a.p_grant_reason || null,
        user_id: a.p_user,
        kinds: a.p_kinds?.length ? a.p_kinds : ["practice"],
        granted: a.p_count,
        expires_on: a.p_expires,
        note: a.p_note || "",
        source: "coach",
        created_by: F.signInAs,
        created_at: new Date().toISOString(),
        teamup_customer: null,
        teamup_pack: null,
      };
    },
    coach_member_credits: () =>
      (F.memberCredits || []).map((c) => ({ grant_reason: null, ...c })),
    coach_member_standing: () =>
      F.memberStanding || { comp_reason: null, dropins: null },
    coach_accounts_to_clear: () => F.toClear || [],
    coach_set_cleared: (a) => {
      const listed = F.newPlayers?.people.find((p) => p.user_id === a.p_user);
      if (listed) listed.stage = "cleared";
      (F.log = F.log || []).push(["cleared", a]);
      F.toClear = (F.toClear || []).filter((x) => x.user_id !== a.p_user);
    },
    coach_set_new_player: (a) => {
      (F.log = F.log || []).push(["new_player", a]);
      return null;
    },
    admin_grants_by_reason: () => F.treasurerGrants || [],
    admin_treasurer_summary: () => F.treasurerSummary,
    admin_deferred_revenue: () => F.treasurerDeferred || [],
    admin_board_summary: (a) => {
      (F.log = F.log || []).push(["board_summary", a]);
      return F.boardSummary(a.p_month);
    },
    admin_save_good_thing: (a) => {
      (F.goodThings ||= {})[a.p_month] = a.p_text.trim();
      return null;
    },
    admin_practice_costs: () => {
      const c = F.practiceCosts ||
        { practices: [], rates: [], pools: [], undated_memberships: 0 };
      const at = (pool, what) =>
        c.rates.find((r) => r.pool === pool && r.what === what)?.cents ?? null;
      return {
        ...c,
        practices: c.practices.map((p) => {
          const pool_cents = at(p.pool, "pool"),
            coach_cents = at(p.pool, "coach");
          const each = (p.paid_cents + p.members_cents) / p.people;
          const needed = pool_cents == null || coach_cents == null
            ? null
            : Math.ceil((pool_cents + coach_cents) / each);
          return { ...p, pool_cents, coach_cents, needed };
        }),
      };
    },
    admin_save_practice_cost: (a) => {
      if (a.p_cents == null) {
        return { error: { message: "Enter an amount. Use 0 if it is free." } };
      }
      const {
        p_pool: pool,
        p_what: what,
        p_cents: cents,
        p_per: per,
        p_starts_on: starts_on,
      } = a;
      F.practiceCosts.rates.push({
        id: "rate-" + pool + what,
        pool,
        what,
        cents,
        per,
        starts_on,
      });
      return null;
    },
    admin_remove_practice_cost: (a) => {
      F.practiceCosts.rates = F.practiceCosts.rates.filter((r) =>
        r.id !== a.p_id
      );
      return null;
    },
    coach_failed_payments: () => F.failedPayments || [],
    my_discount_code: () => F.myCode || null,
    set_my_discount_code: (a) => {
      (F.log = F.log || []).push(["set_code", a]);
      const r = (F.codeResults || {})[String(a.p_code).trim().toUpperCase()];
      if (r && r.ok) F.myCode = r.code;
      return r || { ok: false, message: "That code isn't valid." };
    },
    clear_my_discount_code: () => {
      (F.log = F.log || []).push(["clear_code"]);
      F.myCode = null;
      return null;
    },
    coach_discount_codes: () =>
      (F.codes || []).map((c) => ({ grant_reason: null, ...c })),
    coach_staff_invites: () => F.staffInvites || [],
    coach_invite_staff: (a) => {
      F.staffInvites = (F.staffInvites || []).filter((x) =>
        x.email !== a.p_email
      )
        .concat([{
          email: a.p_email,
          role: a.p_role,
          invited_by_name: "Jamie Rivera",
          created_at: new Date().toISOString(),
        }]);
      return "waiting";
    },
    coach_cancel_staff_invite: (a) => {
      F.staffInvites = (F.staffInvites || []).filter((x) =>
        x.email !== a.p_email
      );
      return null;
    },
    coach_save_discount_code: (a) => {
      (F.log = F.log || []).push(["save_code", a]);
      return "code-new";
    },
    my_team_chat_link: () => F.membership?.active ? F.chatLink || null : null,
    coach_team_chat_link: () => F.chatLink || null,
    coach_set_team_chat_link: ({ p_url }) => {
      F.chatLink = p_url || null;
      return null;
    },
    my_calendar_link: () => F.calendarLink || null,
    make_my_calendar_link: ({ p_neutral }) => {
      F.calendarLinks = (F.calendarLinks || 0) + 1;
      F.calendarLink = {
        token: String(F.calendarLinks).repeat(64),
        neutral: p_neutral,
      };
      return F.calendarLink;
    },
    set_my_calendar_link_neutral: ({ p_on }) => {
      F.calendarLink = { ...F.calendarLink, neutral: p_on };
      return null;
    },
    remove_my_calendar_link: () => {
      F.calendarLink = null;
      return null;
    },
    my_season: () => F.season || { on: true, milestone: null, recap: null },
    set_my_season_notes: ({ p_on }) => {
      F.season = p_on
        ? { on: true, milestone: null, recap: null }
        : { on: false };
      return null;
    },
    set_my_season_match: ({ p_on }) => {
      F.season = { ...F.season, match_on: p_on };
      return null;
    },
    set_my_shared_practices: ({ p_on }) => {
      F.season = {
        on: true,
        milestone: null,
        recap: null,
        ...F.season,
        shared_on: p_on,
      };
      return null;
    },
    my_plays: () => {
      const all = (F.plays || []).map(({ body, ...p }) => ({
        ...p,
        steps: body.steps.length,
      }));
      return F.playsClosed
        ? { allowed: false, plays: [], plans: {}, sessions: F.sessions || {} }
        : {
          allowed: true,
          plays: all,
          plans: F.plans || {},
          sessions: F.sessions || {},
        };
    },
    my_play_suggestions: () => F.suggested || [],
    coach_play_suggestions: () =>
      (F.suggested || []).filter((x) => x.status === "waiting"),
    suggest_play: (a) => {
      const id = a.p_id || "sent-" + a.p_title;
      const row = {
        id,
        title: a.p_title,
        kind: a.p_kind,
        formation: a.p_formation,
        body: a.p_body,
        note: a.p_note,
      };
      F.suggested = [{
        ...row,
        show_name: a.p_show_name,
        status: "waiting",
        answer: "",
        play_id: null,
        sent_at: "2026-12-31T20:00:00Z",
      }, ...(F.suggested || []).filter((x) => x.id !== id)];
      return id;
    },
    withdraw_play_suggestion: ({ p_id }) => {
      F.suggested = F.suggested.filter((x) => x.id !== p_id);
      return null;
    },
    coach_answer_play: ({ p_id, p_add, p_title, p_answer }) => {
      const sent = F.suggested.find((x) => x.id === p_id);
      if (!p_add && !p_answer.trim()) {
        return {
          error: { message: "Tell the player why, in a sentence or two." },
        };
      }
      Object.assign(sent, {
        status: p_add ? "added" : "not_now",
        answer: p_answer,
      });
      if (p_add) {
        F.plays = [...(F.plays || []), {
          ...sent,
          id: "play-" + p_title,
          title: p_title,
        }];
      }
      return p_add ? "play-" + p_title : null;
    },
    my_watches: () => F.watches || { practices: [], asked: [], watching: [] },
    ask_to_watch: ({ p_practice, p_watcher, p_topic, p_note }) => {
      const at = F.watches.practices.find((x) => x.id === p_practice),
        who = at.going.find((x) => x.id === p_watcher);
      if (!who) {
        return {
          error: { message: "Choose someone who is going to that practice." },
        };
      }
      const row = {
        id: "ask",
        practice: p_practice,
        starts_at: at.starts_at,
        name: who.name,
        topic: p_topic,
      };
      F.watches.asked = [{ ...row, note: p_note, status: "asked", saw: "" }];
      return null;
    },
    stop_asking: ({ p_id }) => {
      F.watches.asked = F.watches.asked.filter((x) => x.id !== p_id);
      return null;
    },
    answer_watch: ({ p_id, p_yes }) => {
      F.watches.watching.find((x) => x.id === p_id).status = p_yes
        ? "watching"
        : "not_now";
      F.watches.watching = F.watches.watching.filter((x) =>
        x.status !== "not_now"
      );
      return null;
    },
    tell_watched: ({ p_id, p_saw }) => {
      Object.assign(F.watches.watching.find((x) => x.id === p_id), {
        status: "told",
        saw: p_saw,
      });
      return null;
    },
    challenge_board: () => F.challenge,
    save_challenge: ({ p_score, p_shown }) => {
      F.challenge.mine = { score: p_score, shown: p_shown };
      F.challenge.players++;
      if (p_shown) {
        F.challenge.list.push({ name: "Test P.", score: p_score, me: true });
      }
      return F.challenge;
    },
    show_challenge: ({ p_shown }) => {
      F.challenge.mine.shown = p_shown;
      F.challenge.list = F.challenge.list.filter((x) => !x.me);
      if (p_shown) {
        F.challenge.list.push({
          name: "Test P.",
          score: F.challenge.mine.score,
          me: true,
        });
      }
      return F.challenge;
    },
    skill_helpers: () =>
      F.helpers || { can_offer: false, mine: {}, practices: [], helpers: [] },
    offer_skill: ({ p_practice, p_skill }) => {
      if (p_skill) F.helpers.mine[p_practice] = p_skill;
      else delete F.helpers.mine[p_practice];
      return null;
    },
    play_details: ({ p_play }) => (F.plays || []).find((p) => p.id === p_play),
    coach_save_play: (
      { p_title, p_kind, p_body, p_formation, p_id, p_allow_replace = true },
    ) => {
      const formation = p_formation || "6v6";
      if (p_id) {
        F.plays = (F.plays || []).map((p) =>
          p.id === p_id
            ? { ...p, title: p_title, kind: p_kind, formation, body: p_body }
            : p
        );
        return p_id;
      }
      const existing = (F.plays || []).find((p) =>
        p.title.toLowerCase() === p_title.toLowerCase()
      );
      if (existing && !p_allow_replace) {
        return { error: { message: "Another play already has that name." } };
      }
      const id = existing?.id || "play-" + p_title;
      F.plays = (F.plays || []).filter((p) => p.id !== id)
        .concat([{
          id,
          title: p_title,
          kind: p_kind,
          formation,
          body: p_body,
        }]);
      return id;
    },
    tournament_calendar: () => F.tournaments || [],
    tournament_first_games: () => F.firstGames || {},
    coach_save_first_games: ({ p_tournament, p_games }) => {
      F.firstGames = {
        ...F.firstGames,
        [p_tournament]: Object.fromEntries(
          p_games.map(({ team, at, place }) => [team, { at, place }]),
        ),
      };
      return null;
    },
    tournament_rosters: () => F.tournamentRosters || {},
    answer_tournament: ({ p_tournament, p_answer, p_role }) => {
      const t = F.tournaments.find((x) => x.id === p_tournament);
      const status = p_answer !== "in"
        ? null
        : t[p_role + "_taken"] < t[p_role + "_cap"]
        ? "spot"
        : "waitlist";
      if (t.my_status === "spot") t[t.my_role + "_taken"]--;
      if (status === "spot") t[p_role + "_taken"]++;
      Object.assign(t, {
        my_answer: p_answer,
        my_role: p_role,
        my_status: status,
        my_place: 1,
        my_team: null,
      });
      return { answer: p_answer, status };
    },
    coach_find_tournament_players: () => F.tournamentSearch || [],
    coach_give_tournament_spot: ({ p_tournament, p_user, p_role }) => {
      const list = F.tournamentRosters[p_tournament] ||= [];
      const found = list.find((x) => x.user_id === p_user);
      const name = found?.name ||
        F.tournamentSearch.find((x) => x.id === p_user).name;
      F.tournamentRosters[p_tournament] = list.filter((x) => x !== found)
        .concat([{
          team: null,
          ...found,
          user_id: p_user,
          name,
          answer: "in",
          role: p_role,
          status: "spot",
        }]);
      return null;
    },
    coach_remove_tournament_player: ({ p_tournament, p_user }) => {
      const player = F.tournamentRosters[p_tournament].find((x) =>
        x.user_id === p_user
      );
      Object.assign(player, {
        answer: "out",
        role: null,
        status: null,
        team: null,
      });
      return null;
    },
    coach_suggest_tournament_caps: () => F.capSuggestions || {},
    coach_save_tournament_caps: ({ p_tournament, p_caps }) => {
      const caps = Object.values(p_caps).filter(Boolean);
      const twice = caps.find((cap, i) => caps.indexOf(cap) !== i);
      if (twice) {
        return {
          error: {
            message: "Two players on the same team have cap " + twice + ".",
          },
        };
      }
      for (const player of F.tournamentRosters[p_tournament]) {
        if (player.user_id in p_caps) player.cap = p_caps[player.user_id];
      }
      return null;
    },
    coach_mark_tournament_paid: ({ p_tournament, p_user, p_paid }) => {
      F.tournamentRosters[p_tournament].find((x) => x.user_id === p_user)
        .payment = p_paid ? "paid_outside" : "due";
      return null;
    },
    coach_set_tournament_teams: ({ p_tournament, p_teams }) => {
      const tournament = F.tournaments.find((x) => x.id === p_tournament);
      for (const player of F.tournamentRosters[p_tournament]) {
        if (
          player.user_id in p_teams && player.team !== p_teams[player.user_id]
        ) {
          player.team = p_teams[player.user_id];
          if (tournament.individual_entry) tournament.teams_published = false;
        }
      }
      return null;
    },
    coach_publish_tournament_teams: ({ p_tournament, p_published }) => {
      const tournament = F.tournaments.find((x) => x.id === p_tournament);
      if (p_published) {
        const spots = (F.tournamentRosters[p_tournament] || []).filter((x) =>
          x.status === "spot"
        );
        if (!spots.length) {
          return { error: { message: "Add a player to the roster first." } };
        }
        if (tournament.team_count === 1) {
          for (const player of spots) player.team = 1;
        } else if (spots.some((x) => !x.team)) {
          return { error: { message: "Put every player on a team first." } };
        }
      }
      tournament.teams_published = p_published;
      return null;
    },
    coach_save_tournament: (args) => {
      if (!F.staff) return { error: { message: "Coaches only." } };
      if (args.p_field_cap != null && args.p_goalie_cap == null) {
        return {
          error: {
            message:
              "Enter both the field and goalie spots. Use 0 if there are none.",
          },
        };
      }
      F.tournaments ||= [];
      const id = args.p_id || "tournament-" + (F.tournaments.length + 1);
      const row = Object.fromEntries(
        Object.entries(args).map(([key, value]) => [key.slice(2), value]),
      );
      const monday = new Date(row.starts_on + "T12:00:00Z");
      monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
      row.golden_gate_from = row.is_big
        ? monday.toISOString().slice(0, 10)
        : null;
      const before = F.tournaments.find((t) => t.id === id);
      row.answers_open = !!row.response_due_on && row.field_cap != null;
      if (
        before && (row.team_count !== before.team_count ||
          row.individual_entry !== (before.individual_entry || false))
      ) row.teams_published = false;
      row.team_fee_cents = row.team_fee_cents || null;
      if (row.team_fee_cents) row.price_cents = null;
      F.tournaments = [
        ...F.tournaments.filter((t) => t !== before),
        { field_taken: 0, goalie_taken: 0, ...before, ...row, id },
      ];
      return id;
    },
    coach_set_tournament_share: ({ p_tournament, p_share_cents }) => {
      F.tournaments.find((t) => t.id === p_tournament).price_cents =
        p_share_cents;
      for (const player of F.tournamentRosters[p_tournament]) {
        if (player.status === "spot") player.payment = "due";
      }
      return null;
    },
    my_skills: () => F.skills || { skills: [], statuses: {}, notes: {} },
    set_my_skill_status: ({ p_skill, p_status }) => {
      F.skills = F.skills || { skills: [], statuses: {}, notes: {} };
      F.skills.statuses = { ...(F.skills.statuses || {}), [p_skill]: p_status };
      for (const x of Object.values(F.sessions || {})) {
        for (const k of x.skills) if (k.id === p_skill) k.status = p_status;
        x.check &&= x.skills.some((k) => !k.status);
      }
      return null;
    },
    coach_player_skills: ({ p_player }) => ({
      player_id: p_player,
      skills: (F.skills || {}).skills || [],
      statuses: (F.skillsByPlayer?.[p_player]?.statuses) || {},
      notes: (F.skillsByPlayer?.[p_player]?.notes) || {},
    }),
    my_video_clips: () => (F.videoClips || []),
    coach_save_video_clip: (a) => {
      if (!F.staff) return { error: { message: "Coaches only." } };
      F.videoClips = F.videoClips || [];
      const id = "clip-" + (F.videoClips.length + 1);
      F.videoClips.push({
        id,
        target_kind: a.p_kind,
        target_id: a.p_target,
        title: a.p_title,
        url: a.p_url,
      });
      return id;
    },
    coach_remove_video_clip: (a) => {
      if (!F.staff) return { error: { message: "Coaches only." } };
      F.videoClips = (F.videoClips || []).filter((c) => c.id !== a.p_id);
      return null;
    },
    // Club records (20261229020000_club_records.sql). F.voting and F.deadlines are what the database would return.
    // The rules are settings, as in 20270104030000_voting_lists.sql.
    coach_voting_members: () => {
      const st = F.tables.settings[0];
      return F.voting && {
        rules: {
          needs_usawp: st.voting_needs_usawp ?? true,
          needs_code: st.voting_needs_code ?? true,
          paused_counts: st.voting_paused_counts ?? true,
          comp_counts: st.voting_comp_counts ?? true,
          notice_days: st.voting_notice_days ?? 20,
        },
        ...F.voting,
        quorum_pct: st.voting_quorum_pct ?? F.voting.quorum_pct,
      };
    },
    coach_voting_lists: () => F.votingLists || [],
    coach_save_voting_list: (a) => {
      if (!a.p_held_on) {
        return { error: { message: "Choose the day of the meeting." } };
      }
      const v = F.voting;
      F.votingLists = [{
        id: "list-new",
        meeting: a.p_meeting,
        held_on: a.p_held_on,
        note: a.p_note,
        voters: v.voters,
        quorum: v.quorum,
        quorum_pct: v.quorum_pct,
        rules: { notice_days: 20 },
        saved_at: "2027-01-12T18:00:00Z",
        saved_by: "Sam Lee",
        notice_by: "2027-02-08",
        saved_early: v.as_of < a.p_held_on,
        here: 0,
        voted: 0,
        members: v.members.map((m) => ({
          ...m,
          attendance: null,
          signed_in_at: null,
          voted_at: null,
        })),
      }, ...(F.votingLists || [])];
      return "list-new";
    },
    coach_sign_in_voter: (a) =>
      markVoter(a.p_member, {
        attendance: a.p_how,
        signed_in_at: a.p_how && MARKED,
      }),
    coach_mark_voted: (a) =>
      markVoter(a.p_member, { voted_at: a.p_voted ? MARKED : null }),
    coach_log_voting_list_download: () => null,
    coach_remove_voting_list: (a) => {
      F.votingLists = F.votingLists.filter((l) => l.id !== a.p_id);
      return null;
    },
    coach_compliance: () => F.deadlines || [],
    coach_save_compliance: (a) => {
      if (a.p_kind === "cpr" && !a.p_person) {
        return { error: { message: "Choose whose certification this is." } };
      }
      const old = (F.deadlines || []).find((d) => d.id === a.p_id);
      const staff = F.tables.profiles.find((p) => p.id === a.p_person);
      const item = {
        id: a.p_id || "deadline-new",
        kind: a.p_kind,
        person_id: a.p_person,
        name: staff ? staff.first_name + " " + staff.last_name : "",
        title: old?.title || "CPR certification",
        label: a.p_label,
        held_on: old?.held_on ? a.p_date : null,
        due_on: a.p_date,
        note: a.p_note,
        status: "ok",
      };
      F.deadlines = [...(F.deadlines || []).filter((d) => d !== old), item];
      return item.id;
    },
    coach_remove_compliance: (a) => {
      F.deadlines = F.deadlines.filter((d) => d.id !== a.p_id);
      return null;
    },
    // Practice leads and follow-up (20261229120000_practice_leads_and_radar.sql).
    // The season plan (20270105230000_season_plan.sql). F.season holds the months a scenario fills in.
    coach_season_plan: ({ p_year }) =>
      Array.from({ length: 12 }, (_, i) => {
        const month = p_year + "-" + String(i + 1).padStart(2, "0") + "-01";
        const blank = {
          focus: "",
          skills: [],
          note: "",
          practices: 0,
          planned: 0,
          covered: {},
          dates: [],
        };
        return { month, ...blank, ...F.season?.[month] };
      }),
    // At-home exercises for the focus, and what coaches have read (20270106234000_coach_reads.sql).
    month_focus: () => F.monthFocus || null,
    coach_read_marks: () => ({ can_mark: !!F.canMark, reads: F.reads || {} }),
    coach_set_read: ({ p_item, p_fingerprint }) => {
      F.reads = { ...F.reads, [p_item]: p_fingerprint };
      return null;
    },
    coach_team_skills: () => F.teamSkills || [],
    coach_save_season_month: ({ p_month, p_plan }) => {
      F.season = {
        ...F.season,
        [p_month]: { ...F.season?.[p_month], ...p_plan },
      };
      return null;
    },
    coach_checkin_radar: () =>
      F.tables.settings[0].features?.attrition_radar === false
        ? { error: { message: "Check-in radar is off." } }
        : F.radar || [],
    // Remembering people for a year (20270103020000_checkin_radar_year.sql).
    staff_mark_contacted: (a) => {
      Object.assign(F.radar.find((r) => r.user_id === a.p_user), {
        contacted_on: a.p_contacted ? "2026-12-20" : null,
        contacted_by: a.p_contacted ? "Cody Coach" : null,
      });
      return null;
    },
    // One-tap answers (20270106210000_check_in_answers.sql).
    my_check_in: () => F.checkIn || null,
    answer_check_in: (a) => {
      F.checkIn.answer = a.p_answer;
      return null;
    },
    // Letters for visiting players (20270106220000_visitor_letters.sql).
    staff_write_visitor_letter: () => "11111111-2222-3333-4444-555555555555",
    visitor_letter: () => F.letter || null,
    staff_thank_visitors: () => "11111111-2222-3333-4444-555555555555",
    set_my_birthday_hat: () => null,
    tell_first_practice: ({ p_signup, p_on }) => {
      Object.values(F.hellos).find((x) => x.signup === p_signup).told = p_on;
      return null;
    },
    bless_newcomer: ({ p_signup }) => {
      for (
        const x of Object.values(F.hellos).flatMap((x) => x.newcomers || [])
      ) {
        if (x.signup === p_signup) x.sent = true;
      }
      return null;
    },
    set_going_easy: ({ p_signup, p_how }) => {
      const id = F.tables.signups.find((s) => s.id === p_signup).practice_id;
      F.hellos = {
        ...F.hellos,
        [id]: { ...F.hellos?.[id], easy: p_how || undefined },
      };
      return null;
    },
    staff_going_easy: () => F.easy || [],
    ask_to_walk_in: ({ p_signup, p_on }) => {
      Object.assign(
        Object.values(F.hellos).find((x) => x.signup === p_signup),
        { told: true, wants_walk: p_on },
      );
      return null;
    },
    offer_to_walk_in: ({ p_signup, p_on }) => {
      for (
        const x of Object.values(F.hellos).flatMap((x) => x.newcomers || [])
      ) {
        if (x.signup === p_signup) x.walk = p_on ? "me" : "open";
      }
      return null;
    },
    answer_socials: (a) => {
      F.checkIn.socials = a.p_yes;
      return null;
    },
    // A week after a new player's first practice (20270106232000_host_question.sql).
    my_host_questions: () => F.hostQuestions || [],
    answer_host_question: () => null,
    // A first spot (20270106230000_first_spot.sql): with the details saved, the practice can be booked.
    save_first_spot: (a) => {
      if (!a.p.emergency_phone) {
        return {
          error: { message: "Please fill in: emergency contact phone number." },
        };
      }
      Object.assign(F.tables.profiles.find((x) => x.id === F.signInAs), a.p, {
        first_spot_at: "2026-12-20T00:00:00Z",
      });
      for (const price of Object.values(F.prices || {})) price.problem = null;
      return null;
    },
    staff_set_no_check_ins: (a) => {
      F.radar.find((r) => r.user_id === a.p_user).no_contact = a.p_no;
      return null;
    },
    set_my_no_check_ins: ({ p_no }) => {
      F.tables.profiles.find((x) => x.id === F.signInAs).no_check_ins = p_no
        ? "player"
        : null;
      return null;
    },
    staff_referees: () => F.referees || [],
    staff_set_referee: (a) => {
      F.referees = [
        ...(F.referees || []).filter((r) => r.user_id !== a.p_user),
        {
          user_id: a.p_user,
          level: a.p_level,
        },
      ]
        .filter((r) => r.level);
      return null;
    },
    // Team events, volunteers and money outside Stripe (20261229150000_club_events_and_volunteers.sql).
    club_events_feed: () =>
      F.clubEvents || { error: { message: "Team events are off." } },
    answer_club_event: (a) => {
      const e = F.clubEvents.find((x) => x.id === a.p_event);
      e.my_guests = a.p_going ? a.p_guests : null;
      e.going = a.p_going ? ["Jamie R." + (a.p_guests ? " +1" : "")] : [];
      e.count = a.p_going ? 1 + a.p_guests : 0;
      return null;
    },
    take_event_shift: (a) => {
      const s = F.clubEvents.flatMap((e) => e.shifts).find((x) =>
        x.id === a.p_shift
      );
      s.mine = a.p_take;
      s.taken += a.p_take ? 1 : -1;
      return null;
    },
    coach_save_club_event: (a) => a.p_id || "event-new",
    coach_cancel_club_event: (a) => {
      F.clubEvents.find((x) => x.id === a.p_id).cancelled = true;
      return null;
    },
    coach_log_volunteer: (a) => {
      const people =
        (F.clubEvents || []).flatMap((e) => e.shifts).find((x) =>
          x.id === a.p_shift
        )?.people || [];
      for (const x of people) if (x.user_id === a.p_user) x.logged = "log-1";
      return null;
    },
    coach_unlog_volunteer: () => null,
    coach_volunteer_record: () => F.volunteerRecord,
    superlatives_feed: () =>
      F.superlatives || { phase: "none", can_vote: true },
    set_superlatives_running: ({ p_in }) => {
      F.superlatives.in = p_in;
      return null;
    },
    vote_superlative: ({ p_award, p_choice }) => {
      F.superlatives.awards.find((a) => a.id === p_award).my_vote = p_choice;
      return null;
    },
    staff_save_superlatives: (a) => {
      (F.log = F.log || []).push(["superlatives", a]);
      if (a.p_titles.length > 12) {
        return { error: { message: "Add between 1 and 12 awards." } };
      }
      F.superlatives = {
        phase: "open",
        can_vote: true,
        in: false,
        season: 2026,
        players: [],
        voters: 0,
        closes_at: new Date(Date.parse(a.p_last_day) + 32 * 36e5).toISOString(),
        awards: a.p_titles.map((title, i) => ({
          id: "aw-" + i,
          title,
          my_vote: null,
          winners: null,
        })),
      };
      return null;
    },
    staff_end_superlatives: () => {
      F.superlatives.phase = "closed";
      return null;
    },
    staff_share_superlatives: ({ p_awards }) => {
      const awards = F.superlatives.awards.filter((a) =>
        p_awards.includes(a.id)
      );
      F.superlatives = {
        ...F.superlatives,
        phase: "shared",
        shared_at: new Date().toISOString(),
        awards,
      };
      return null;
    },
    staff_remove_superlatives: () => {
      F.superlatives = null;
      return null;
    },
    award_jar_feed: () =>
      F.awardJar ||
      { season: 2026, reading: null, can_add: true, mine: [], seasons: null },
    add_award_note: ({ p_note, p_title }) => {
      if (p_note === "Too much") {
        return { error: { message: "You have 30 notes in the jar." } };
      }
      F.awardJar.mine.unshift({
        id: "n-new",
        season: 2026,
        note: p_note,
        title: p_title || null,
      });
      return null;
    },
    remove_award_note: ({ p_id }) => {
      const without = (list) => list.filter((n) => n.id !== p_id);
      F.awardJar = {
        ...F.awardJar,
        mine: without(F.awardJar.mine),
        seasons: F.awardJar.seasons?.map((s) => ({
          ...s,
          notes: without(s.notes),
        })),
      };
      return null;
    },
    // The page as it is when an admin opens it, unless the test says otherwise.
    board: () => F.board || null,
    board_photo: ({ p_user }) => (F.boardPhotos || {})[p_user] || null,
    admin_save_board_role: ({ p_user, p_role }) => {
      const m = F.board.members.find((x) => x.id === p_user);
      const who = (F.findPlayers || []).find((x) => x.id === p_user);
      if (m) m.role = p_role.trim();
      else {
        F.board.members.push({
          id: p_user,
          name: who.first_name + " " + who.last_name[0] + ".",
          role: p_role.trim(),
          email: null,
          pronouns: null,
          photo_at: null,
          show_pronouns: false,
        });
      }
      return null;
    },
    admin_save_board_invite: (a) => {
      (F.log = F.log || []).push(["board invite", a]);
      const card = {
        id: a.p_id || "waiting-1",
        name: a.p_first.trim() + " " + a.p_last.trim()[0] + ".",
        role: a.p_role.trim(),
        email: a.p_email.trim() || null,
        pronouns: null,
        photo_at: null,
        waiting: {
          first: a.p_first.trim(),
          last: a.p_last.trim(),
          email: a.p_join_email.trim(),
        },
      };
      const m = F.board.members.find((x) => x.id === card.id);
      if (m) Object.assign(m, card);
      else F.board.members.push(card);
      return false;
    },
    admin_remove_board_member: ({ p_user }) => {
      F.board.members = F.board.members.filter((x) => x.id !== p_user);
      return null;
    },
    admin_order_board: ({ p_users }) => {
      F.board.members.sort((a, b) =>
        p_users.indexOf(a.id) - p_users.indexOf(b.id)
      );
      return null;
    },
    save_board_card: (a) => {
      (F.log = F.log || []).push(["board card", a]);
      const m = F.board.members.find((x) => x.id === a.p_user);
      Object.assign(m, {
        email: a.p_email.trim() || null,
        show_pronouns: a.p_show_pronouns,
      });
      return null;
    },
    save_photo: (a) => {
      (F.log = F.log || []).push(["photo", a]);
      F.boardPhotos = { ...F.boardPhotos, [a.p_user]: a.p_photo };
      const saved = a.p_photo ? new Date().toISOString() : null,
        m = F.board?.members.find((x) => x.id === a.p_user);
      if (m) m.photo_at = saved;
      const others = (F.pictures || []).filter((x) => x.user_id !== a.p_user);
      const mine = (F.pictures || []).find((x) => x.user_id === a.p_user);
      F.pictures = [...others, {
        avatar: null,
        ...mine,
        user_id: a.p_user,
        thumb: a.p_thumb,
        photo_at: saved,
      }];
      return null;
    },
    player_pictures: ({ p_users }) =>
      (F.pictures || []).filter((x) => p_users.includes(x.user_id)).map((
        x,
      ) => ({ hat_off: null, ...x })),
    set_my_avatar: ({ p_avatar }) => {
      const id = session.user.id,
        mine = (F.pictures || []).find((x) => x.user_id === id);
      F.pictures = [...(F.pictures || []).filter((x) => x !== mine), {
        ...mine,
        user_id: id,
        avatar: p_avatar,
      }];
      return null;
    },
    admin_remove_photo: ({ p_user }) => {
      F.pictures = F.pictures.filter((x) => x.user_id !== p_user);
      return null;
    },
    after_practice_feed: () => F.after || {},
    save_after_practice: ({ p_practice, p_plan, p_place, p_details }) => {
      const list = F.after?.[p_practice] || [],
        words = { place: p_place, details: p_details };
      const plan = {
        id: "after-new",
        ...words,
        mine: true,
        can_edit: true,
        in: true,
        count: 1,
        names: ["Jamie R."],
      };
      F.after = {
        ...F.after,
        [p_practice]: p_plan
          ? list.map((a) => (a.id === p_plan ? { ...a, ...words } : a))
          : [...list.map((a) => afterIn(a, false)), plan],
      };
      return null;
    },
    remove_after_practice: ({ p_plan }) => {
      for (const id in F.after) {
        F.after[id] = F.after[id].filter((a) => a.id !== p_plan);
      }
      return null;
    },
    join_after_practice: ({ p_plan, p_in }) => {
      for (const id in F.after) {
        F.after[id] = F.after[id].map((a) =>
          afterIn(a, a.id === p_plan && p_in)
        );
      }
      return null;
    },
    my_volunteering: () => F.volunteering,
    set_my_abc_certificate: (a) => {
      F.volunteering.abc_cert_expires = a.p_expires;
      return null;
    },
    coach_off_stripe: () => F.offStripe || [],
    coach_add_off_stripe: (a) => {
      F.offStripe = [{
        id: "off-new",
        on_date: a.p_on,
        source: a.p_source,
        category: a.p_category,
        amount_cents: a.p_amount_cents,
        note: a.p_note,
      }, ...(F.offStripe || [])];
      return "off-new";
    },
    coach_remove_off_stripe: (a) => {
      F.offStripe = F.offStripe.filter((o) => o.id !== a.p_id);
      return null;
    },
    // Pausing, coming back, introductions and tournament extras (20261229160000_player_lifecycle.sql).
    my_pause_options: () =>
      F.pauseOptions || { error: { message: "Membership pauses are off." } },
    pause_my_membership: (a) => {
      if (!a.p_starts || !a.p_ends) {
        return {
          error: { message: "Pick the first and last day of the pause." },
        };
      }
      F.pauseOptions.left--;
      F.pauseOptions.upcoming = [{
        id: "pause-1",
        starts_on: a.p_starts,
        ends_on: a.p_ends,
      }];
      return { id: "pause-1", shift_days: 14, stripe_subscription_id: "sub_1" };
    },
    remove_my_pause: () => {
      F.pauseOptions.upcoming = [];
      return { id: "pause-1", shift_days: 0, stripe_subscription_id: "sub_1" };
    },
    coach_set_pause_limits: () => null,
    my_comeback_practice: () => F.comeback || null,
    claim_comeback_practice: () => {
      F.comeback = null;
      return null;
    },
    coach_comeback_summary: () =>
      F.comebackTotals || { given: 0, used: 0, value_cents: 0 },
    my_welcome_back: () => F.welcomeBack || null,
    // The new player waitlist (20270103010000_new_player_waitlist.sql).
    my_new_player_waitlist: () => F.newPlayer || null,
    my_new_players: () => F.hosting || [],
    // The door (20270107300000_approval_door.sql).
    my_door: () => F.door || "open",
    admin_door: () => F.atDoor || { waiting: [], emails: [] },
    admin_approve_account: (a) => {
      const x = F.atDoor.waiting.find((p) => p.user_id === a.p_user);
      F.atDoor.waiting = F.atDoor.waiting.filter((p) => p !== x);
      const known = F.newPlayers.people.find((p) => p.user_id === a.p_user);
      if (known) known.for = a.p_for;
      else {
        F.newPlayers.people.push({
          ...x,
          for: a.p_for,
          experience: a.p_for === "bootcamp" ? "new" : "played",
          stage: "applied",
          practice: null,
          host: null,
        });
      }
      return null;
    },
    admin_approve_email: (a) => {
      F.atDoor.emails.push({
        email: a.p_email,
        for: a.p_for,
        approved_on: "2027-01-02",
      });
      return false;
    },
    admin_remove_approved_email: (a) => {
      F.atDoor.emails = F.atDoor.emails.filter((e) => e.email !== a.p_email);
      return null;
    },
    coach_new_players: () => F.newPlayers || { people: [], practices: [] },
    coach_invite_new_player: (a) => {
      const { people, practices } = F.newPlayers;
      const { id, title, starts_at } = practices.find((n) =>
        n.id === a.p_practice
      );
      Object.assign(people.find((p) => p.user_id === a.p_user), {
        stage: "invited",
        practice: { id, title, starts_at, state: "coming", booked: false },
      });
      return null;
    },
    coach_set_new_player_host: (a) => {
      const m = (F.members || []).find((x) => x.id === a.p_host);
      F.newPlayers.people.find((p) => p.user_id === a.p_user).host = m
        ? m.first_name + " " + m.last_name
        : null;
      return null;
    },
    coach_remove_new_player: (a) => {
      F.newPlayers.people.find((p) => p.user_id === a.p_user).stage =
        a.p_removed ? "removed" : "applied";
      return null;
    },
    tournament_extras_feed: () => F.tournamentExtras || null,
    save_my_tournament_extras: (a) => {
      const { mine } = F.tournamentExtras[a.p_tournament];
      Object.assign(mine, {
        division: a.p_division,
        ride: a.p_ride,
        housing: a.p_housing,
        wtnb_game: a.p_wtnb_game,
        team_housing: a.p_team_housing || null,
      });
      return null;
    },
    coach_save_tournament_extras: () => null,
    team_news_feed: () => (F.teamNews || []),
    coach_post_team_news: (a) => {
      if (!F.staff) return { error: { message: "Coaches only." } };
      F.teamNews = F.teamNews || [];
      const id = "news-" + (F.teamNews.length + 1);
      F.teamNews.unshift({
        id,
        title: a.p_title,
        body: a.p_body,
        link_url: a.p_link_url || null,
        link_label: a.p_link_label || null,
        starts_on: a.p_starts_on || null,
        pinned: !!a.p_pinned,
        keep_after: a.p_keep_after,
        expires_on: a.p_expires_on,
        created_at: new Date().toISOString(),
      });
      return id;
    },
    coach_remove_team_news: (a) => {
      if (!F.staff) return { error: { message: "Coaches only." } };
      F.teamNews = (F.teamNews || []).filter((n) => n.id !== a.p_id);
      F.pastNews = (F.pastNews || []).filter((n) => n.id !== a.p_id);
      return null;
    },
    past_team_news: () =>
      (F.pastNews || []).filter((n) => F.staff || !n.hidden),
    news_picture: () => "/9j/AA==",
    coach_remove_news_picture: (a) => {
      F.pastNews.forEach((n) =>
        n.pictures = (n.pictures || []).filter((p) => p.id !== a.p_id)
      );
      return null;
    },
    coach_keep_team_news: (a) => {
      if (!F.staff) return { error: { message: "Coaches only." } };
      F.pastNews = F.pastNews.map((n) =>
        n.id === a.p_id ? { ...n, hidden: !a.p_keep } : n
      );
      return null;
    },
    coach_set_skill_note: ({ p_player, p_skill, p_note }) => {
      F.skillsByPlayer = F.skillsByPlayer || {};
      F.skillsByPlayer[p_player] = F.skillsByPlayer[p_player] ||
        { statuses: {}, notes: {} };
      const cleaned = String(p_note || "").trim();
      if (!cleaned) delete F.skillsByPlayer[p_player].notes[p_skill];
      else {F.skillsByPlayer[p_player].notes[p_skill] = {
          note: cleaned,
          updated_at: new Date().toISOString(),
        };}
      return null;
    },
    coach_remove_play: ({ p_play }) => {
      F.plays = F.plays.filter((p) => p.id !== p_play);
      return null;
    },
    past_practice_plans: () =>
      F.pastPlans || { allowed: false, plans: [], skills: [], plays: [] },
    coach_other_plans: () => F.otherPlans || [],
    // Real times (20270105220000_real_practice_times.sql).
    coach_plan_times: ({ p_practice }) => F.planTimes?.[p_practice] || null,
    coach_save_plan_times: ({ p_practice, p_took }) => {
      F.planTimes[p_practice].took = p_took;
      return null;
    },
    coach_save_plan: ({ p_practice, p_plan }) => {
      F.plans = { ...F.plans, [p_practice]: p_plan.plays };
      const skills = p_plan.skills.map((id) => ({
        ...F.skills.skills.find((s) => s.id === id),
        status: null,
      }));
      F.sessions = {
        ...F.sessions,
        [p_practice]: {
          sets: p_plan.sets,
          note: p_plan.note,
          skills,
          check: false,
          minutes: p_plan.minutes,
        },
      };
      return null;
    },
    my_owed: () => F.owed || [],
    my_account_credit: () =>
      F.credit || { balance: 0, teamup_cents: 0, entries: [] },
    my_pack: () => F.pack || null,
    save_push_subscription: () => null,
    remove_push_subscription: () => null,
    coach_pauses: (a) =>
      (F.pauses || []).filter((z) => !a.p_user || z.user_id === a.p_user),
    coach_save_pause: (a) => {
      (F.log = F.log || []).push(["pause_save", a]);
      return {
        id: "pz-new",
        shift_days: 7,
        stripe_subscription_id: "sub_x",
        still_booked: 2,
      };
    },
    coach_end_membership: (a) => {
      (F.log = F.log || []).push(["membership_end", a]);
      return null;
    },
    coach_end_pause: (a) => {
      (F.log = F.log || []).push(["pause_end", a]);
      return { id: a.p_pause, shift_days: 0, stripe_subscription_id: "sub_x" };
    },
    coach_account_credit: (a) =>
      (F.memberCredit && F.memberCredit[a.p_user]) ||
      { balance: 0, teamup_cents: 0, entries: [] },
    coach_change_account_credit: (a) => {
      (F.log = F.log || []).push(["account_credit", a]);
      return 2000 + a.p_cents;
    },
    coach_refund_as_credit: (a) => {
      (F.log = F.log || []).push(["refund_as_credit", a]);
      return a.p_cents;
    },
    coach_pack_refund_quote: () =>
      F.packQuote || { problem: "That is not a bootcamp pack bought here." },
    coach_refund_pack_as_credit: (a) => {
      (F.log = F.log || []).push(["pack_refund_as_credit", a]);
      return { already: false, card_cents: 0, credit_cents: 4875, sessions: 3 };
    },
    my_data: () => ({
      about: "Everything",
      profile: F.tables.profiles.find((x) => x.id === F.signInAs),
      signups: [],
      teamup_history: F.teamup || [],
    }),
    my_account_closing: () =>
      F.closing || { closed: false, blockers: [], warnings: [] },
    coach_problems: () => F.problems || [],
    feedback_readers: () => F.feedbackReaders || [],
    feedback_pass: () => "aaaaaaaa-0000-4000-8000-0000000000ff",
    send_feedback: (a) => {
      (F.log = F.log || []).push(["feedback", a]);
      return null;
    },
    admin_feedback: () => F.feedback || [],
    admin_set_feedback_done: (a) => {
      const f = F.feedback.find((x) => x.id === a.p_id);
      f.done_on = a.p_done ? "2026-12-12" : null;
      f.done_by_name = a.p_done ? "Test Coach" : null;
      return null;
    },
    coach_app_errors: () => F.appErrors || [],
    report_app_error: () => !F.reportsFull,
    ask_for_help: () => F.helpFull ? null : 12,
    count_refusal: () => null,
    admin_problem_cases: () => F.cases || [],
    admin_refusals: () => F.refusals || [],
    admin_cases_sent: () => F.casesSent || [],
    admin_update_case: (a) => {
      const c = F.cases.find((x) => x.id === a.p_case);
      if (a.p_step === "take" || a.p_step === "leave") {
        c.mine = a.p_step === "take";
        c.handled_by_name = c.mine ? "Test Coach" : null;
      } else {
        c.closed_at = a.p_step === "close" ? "2026-12-12T20:00:00Z" : null;
        c.closed_by_name = c.closed_at && "Test Coach";
        c.outcome = a.p_outcome;
      }
      return null;
    },
    coach_pack_checkout_holds: () => F.packCheckoutHolds || [],
    coach_refunds_due: () => F.refundsDue || [],
    staff_pool_closure_checklist: () => {
      const { refunds_due_cents, ...checklist } = F.poolClosureChecklist;
      return F.tables.profiles.find((p) => p.id === F.signInAs).role === "admin"
        ? { ...checklist, refunds_due_cents }
        : checklist;
    },
    staff_mark_pool_called: () => {
      F.poolClosureChecklist.pool_called_at = new Date().toISOString();
      F.poolClosureChecklist.pool_called_by = "Test Coach";
      return rpcs.staff_pool_closure_checklist();
    },
    coach_crisis_cancel_practice: (a) => {
      F.tables.practices.find((p) => p.id === a.p_practice).cancelled = true;
      return { notified: 2, refunds_queued: 1, signup_ids: [] };
    },
    coach_edit_practices: (a) => a.p_token ? { count: 1 } : F.scheduleEdit,
    coach_add_practices: (a) => a.p_token ? { count: 1 } : F.scheduleAdd,
    coach_money_checks: () => F.moneyChecks || [],
    coach_review_money_problem: (a) => {
      (F.log = F.log || []).push(["review", a]);
      F.problems = (F.problems || []).filter((x) =>
        x.stripe_id !== a.p_stripe_id
      );
      return null;
    },
    coach_money_report: (a) => {
      (F.log = F.log || []).push(["money_report", a]);
      return F.moneyReport || [];
    },
    coach_money_lines: () => F.moneyLines || [],
    coach_attendance_weeks: () => F.attWeeks || [],
    coach_renewals: () => (F.renewals || []),
    coach_birthdays: () => (F.birthdays || []),
    coach_credit_balances: () => (F.balances || []),
    coach_attendance_slots: () => F.attSlots || [],
    coach_attendance_sessions: () => F.attSessions || [],
    coach_activity: (a) => {
      (F.log = F.log || []).push(["activity", a]);
      return (F.activity || []).filter((r) =>
        !a.p_user || r.subject_user === a.p_user
      ).filter((r) => !a.p_before || r.id < a.p_before).filter((r) =>
        !a.p_sensitive ||
        ["report_opened", "details_exported", "refund"].includes(r.action)
      )
        .slice(0, a.p_limit || 200);
    },
    staff_log_export: (a) => {
      (F.log = F.log || []).push(["export", a]);
      return null;
    },
    coach_owed: () => F.coachOwed || [],
    coach_add_player: (a) => {
      (F.log = F.log || []).push(["add_player", a]);
      return F.addResult ||
        {
          signup_id: "s-added",
          via: "owe",
          amount: 1500,
          name: "Alex Park",
          card_ok: false,
        };
    },
    coach_waive_owed: (a) => {
      (F.log = F.log || []).push(["waive", a]);
      return null;
    },
    set_card_charge_ok: (a) => {
      (F.log = F.log || []).push(["card_ok", a]);
      const me = F.tables.profiles.find((x) => x.id === F.signInAs);
      if (a.p_ok) {
        throw new Error("Agree to the payment agreement on your Account page.");
      }
      me.card_charge_ok_at = null;
      const pay = F.tables.current_agreements.find((g) => g.kind === "payment");
      F.tables.agreement_acceptances = F.tables.agreement_acceptances.filter((
        x,
      ) => x.agreement_id !== pay?.id);
      return me.card_charge_ok_at;
    },
    coach_revoke_credits: (a) => {
      (F.log = F.log || []).push(["revoke", a]);
      return null;
    },
    teamup_signup_url: () => {
      const st = F.tables.settings?.[0];
      return st?.teamup_signups_at &&
          !(F.signupsHere || []).includes(F.signInAs)
        ? st.teamup_url
        : null;
    },
    coach_teamup_signups: () => ({
      spots: 3,
      waiting: 1,
      practices: 2,
      here: (F.signupsHere || []).map((id) => ({
        id,
        name: F.names?.[id] || "Sam Park",
      })),
    }),
    coach_set_teamup_signups: (a) => {
      (F.log = F.log || []).push(["teamup_signups", a]);
      Object.assign(
        F.tables.settings[0],
        a.p_on
          ? { teamup_signups_at: new Date().toISOString(), teamup_url: a.p_url }
          : { teamup_signups_at: null },
      );
      return { on: a.p_on };
    },
    coach_set_teamup_exception: (a) => {
      (F.log = F.log || []).push(["teamup_exception", a]);
      F.signupsHere = (F.signupsHere || []).filter((id) => id !== a.p_user)
        .concat(a.p_here ? [a.p_user] : []);
      return null;
    },
    coach_set_bookings_paused: (a) => {
      (F.log = F.log || []).push(["bookings_paused", a]);
      Object.assign(
        F.tables.settings[0],
        a.p_paused
          ? {
            bookings_paused_at: new Date().toISOString(),
            bookings_paused_note: a.p_note || null,
            bookings_paused_by: F.signInAs,
          }
          : {
            bookings_paused_at: null,
            bookings_paused_note: null,
            bookings_paused_by: null,
          },
      );
      return a.p_paused
        ? { paused: true }
        : { paused: false, holds_restored: 2, practices_rechecked: 1 };
    },
    coach_set_features: (a) => {
      (F.log = F.log || []).push(["features", a]);
      const st = F.tables.settings[0];
      st.features = { ...st.features, ...a.p_features };
      return st.features;
    },
    coach_spots_held: () => F.spotsHeld || { practices: [], tournaments: [] },
    coach_set_blocked: (a) => {
      (F.log = F.log || []).push(["block", a]);
      return null;
    },
    coach_teamup_summary: () =>
      F.tuSummary ||
      {
        imports: [],
        people: 0,
        connected: 0,
        without_email: 0,
        future_registrations: 0,
        unmatched_registrations: [],
      },
    checkout_status: (a) => {
      if (F.checkoutStatuses?.[`${a.p_kind}:${a.p_ref}`]) {
        return F.checkoutStatuses[`${a.p_kind}:${a.p_ref}`];
      }
      if (a.p_kind === "practice") {
        if (
          F.flip?.table === "signups" &&
          (F.flip.checkout || F.flip.id) === a.p_ref
        ) {
          F.checkoutStatusReads = (F.checkoutStatusReads || 0) + 1;
          if (F.checkoutStatusReads >= (F.flip.afterReads || 1)) {
            // Stripe's webhook confirms the spot first, so the signup already says so.
            Object.assign(
              F.tables.signups.find((x) => x.id === F.flip.id) || {},
              F.flip.set,
            );
            return { status: "confirmed" };
          }
        }
        const s = (F.tables?.signups || []).find((x) => x.id === a.p_ref);
        return s?.status === "confirmed"
          ? {
            status: "confirmed",
            owed: !!(s.owed_since || s.added_by || F.owed?.some((o) =>
              o.signup_id === a.p_ref
            )),
          }
          : { status: "processing" };
      }
      return { status: "unknown" };
    },
    my_cancellation_quote: (a) =>
      F.cancellationQuoteError
        ? { error: { message: F.cancellationQuoteError } }
        : F.cancellationQuotes?.[a.p_signup] || {
          status: F.tables.signups.find((s) => s.id === a.p_signup)?.status ||
            "confirmed",
          pct: 100,
          amount_cents: 1500,
          text: (() => {
            const s = (F.tables?.signups || []).find((x) =>
              x.id === a.p_signup
            );
            if (s?.status === "waitlist") {
              return "You will lose your place in line.";
            }
            if (
              s?.status === "pending"
            ) {
              return "You have not paid yet, so nothing is charged. Your spot goes to the next person.";
            }
            const p = s
              ? (F.tables?.practices || []).find((x) => x.id === s.practice_id)
              : null;
            if (s?.paid_via === "stripe" && p) {
              const now = Date.now();
              if (p.full_refund_by && now <= Date.parse(p.full_refund_by)) {
                return "Your $15 is refunded to your card.";
              }
              if (
                p.cancel_by && now <= Date.parse(p.cancel_by) &&
                p.late_refund_pct > 0
              ) {
                return `You get 50% back ($7.50).`;
              }
            }
            return "Your $15 is refunded to your card.";
          })(),
        },
    coach_teamup_people: () => F.tuPeople || [],
    coach_teamup_import_begin: (a) => {
      F.teamupRun = "tu-run-1";
      F.teamupManifest = a.p_files;
      return F.teamupRun;
    },
    coach_teamup_import_chunk: (a) => {
      (F.imports = F.imports || []).push({
        kind: a.p_kind,
        n: a.p_rows.length,
        replace: a.p_chunk === 0,
        file: a.p_file,
        first: a.p_rows[0] || null,
      });
      return {
        run_id: a.p_run,
        kind: a.p_kind,
        chunk: a.p_chunk,
        rows: a.p_rows.length,
      };
    },
    coach_teamup_import_fail: () => null,
    coach_teamup_import_publish: () =>
      F.teamupPublishError
        ? { error: F.teamupPublishError }
        : { status: "queued", published: false },
    coach_teamup_import_status: () => {
      if (F.teamupStatusError) return { error: F.teamupStatusError };
      if (F.teamupWorkerStalled) {
        return { status: "queued", published: false, worker_stalled: true };
      }
      const report = (F.teamupManifest || []).map((m) => ({
        kind: m.kind,
        file: m.file,
        rows: m.row_count,
        matched: m.kind === "emails" ? 1 : 0,
        unmatched: m.kind === "emails"
          ? [{ name: "Nobody Here", email: "x@example.test" }]
          : [],
        ambiguous: [],
        review: m.kind === "emails"
          ? [{ name: "Jamie Rivera", email: "jamie.r@example.test" }]
          : [],
        held: m.kind === "attendances" ? 2 : 0,
      }));
      return {
        status: "published",
        published: true,
        files: report,
        sync: {
          registrations_matched: 3,
          newly_connected: 2,
          brought_up_to_date: 5,
        },
      };
    },
    coach_teamup_import: (a) => {
      (F.imports = F.imports || []).push({
        kind: a.p_kind,
        n: a.p_rows.length,
        replace: a.p_replace,
        file: a.p_file,
        first: a.p_rows[0] || null,
      });
      return a.p_kind === "emails"
        ? {
          kind: a.p_kind,
          rows: a.p_rows.length,
          matched: 1,
          unmatched: [{ name: "Nobody Here", email: "x@example.test" }],
          ambiguous: [],
          review: [{ name: "Jamie Rivera", email: "jamie.r@example.test" }],
        }
        : {
          kind: a.p_kind,
          rows: a.p_rows.length,
          matched: 0,
          unmatched: [],
          ambiguous: [],
          no_email_left_out: a.p_kind === "attendances" && a.p_replace ? 2 : 0,
        };
    },
    coach_teamup_sync: () => ({
      registrations_matched: 3,
      newly_connected: 2,
      brought_up_to_date: 5,
    }),
    coach_teamup_set_email: (a) => {
      (F.log = F.log || []).push(["set_email", a]);
      return null;
    },
    coach_teamup_link: (a) => {
      (F.log = F.log || []).push(["link", a]);
      return {};
    },
    coach_teamup_unlink: (a) => {
      (F.log = F.log || []).push(["unlink", a]);
      return null;
    },
    coach_teamup_duplicates: () => F.tuDupes || [],
    coach_renewal_handoff: () => F.tuHandoff || [],
    coach_teamup_merge: (a) => {
      (F.log = F.log || []).push(["merge", a]);
      return {
        kept: a.p_a,
        name: "Jamie Rivera",
        email: "jamie@example.test",
        connected: true,
      };
    },
    coach_teamup_not_same: (a) => {
      (F.log = F.log || []).push(["not_same", a]);
      return null;
    },
    // USA Water Polo import (20261221120000_usawp_import.sql). F.usawp: { last, answers, preview, applyResult }. Staging
    // returns F.usawp.preview as the staged run; answers change it in place, as the database reads answers live.
    // F.usawp.refuse = { message, status }: the next Apply or answer is refused with that message, and the run is left in
    // that status ("superseded", "applied"; none for a day-old run), as the database would have it.
    coach_usawp_last: () => F.usawp?.last || null,
    coach_usawp_answers: () => F.usawp?.answers || [],
    coach_usawp_stage: (a) => {
      for (
        const col of [
          "First Name",
          "Last Name",
          "Date of Birth",
          "Individual Membership Memb No.",
          "Individual Membership Exp Date",
        ]
      ) {
        if (!(a.p_rows || []).some((r) => col in r)) {
          return {
            error: { message: `The file is missing the "${col}" column.` },
          };
        }
      }
      F.usawp.current = JSON.parse(JSON.stringify(F.usawp.preview));
      F.usawp.current.run.status = "staged";
      return F.usawp.current;
    },
    coach_usawp_preview: (a) =>
      (F.usawp?.current || F.usawp?.preview)?.run.id === a.p_run
        ? F.usawp.current || F.usawp.preview
        : { error: { message: "That import was not found." } },
    coach_usawp_answer: (a) => {
      const run = F.usawp.current || F.usawp.preview;
      if (F.usawp.refuse) return usawpRefuse(run);
      const people = ["fill", "review", "no_change", "none"].flatMap((k) =>
        run[k]
      ).filter((x) => x.person === a.p_person);
      for (const x of people) {
        for (const c of x.candidates) {
          if (c.kind === a.p_kind && c.id === a.p_id) {
            c.answer = a.p_answer === "later" ? null : a.p_answer;
          }
        }
        x.answer = x.candidates.some((c) => c.answer === "same")
          ? "same"
          : x.candidates.every((c) => c.answer === "not_same")
          ? "not_same"
          : null;
      }
      return people[0] ||
        { error: { message: "That match is not on this import." } };
    },
    coach_usawp_apply: (a) => {
      const run = F.usawp.current || F.usawp.preview;
      if (F.usawp.refuse) return usawpRefuse(run);
      run.run.status = "applied";
      F.usawp.last = {
        id: a.p_run,
        file_name: run.run.file_name,
        export_date: run.run.export_date,
        applied_at: new Date().toISOString(),
        applied_by: "Jamie Rivera",
        summary: { rows: run.counts.people, ...F.usawp.applyResult },
      };
      return F.usawp.applyResult;
    },
    coach_usawp_undo: (a) => {
      F.usawp.answers = (F.usawp.answers || []).filter((x) =>
        x.id !== a.p_answer
      );
      return null;
    },
    coach_teamup_history: () =>
      F.tuHist ||
      {
        attendances: [{
          starts_at: "2026-11-20T02:45:00Z",
          class_type: "Water Polo Practice",
          status: "attended",
          booking_method: "Drop in",
        }],
        invoices: [],
        memberships: [],
        sessions: [{
          source: "teamup",
          starts_at: "2026-11-20T02:45:00Z",
          what: "Water Polo Practice",
          venue: "MLK Pool",
          role: null,
          status: "came",
          paid_with: "Drop in",
          amount_cents: null,
        }],
        payments: [],
        teamup_memberships: [],
        totals: {
          came: 1,
          first_came: "2026-11-20T02:45:00Z",
          from_teamup: 1,
          paid_cents: 0,
          refunded_cents: 0,
        },
        account_credits: [],
      },
  };

  window.supabase = {
    createClient(url, key, opts) {
      record({ type: "client", url, key, opts });
      return {
        from: (t) => new Query(t),
        rpc: (name, args) => new Rpc(name, args),
        functions: {
          invoke: async (name, { body }) => {
            record({ type: "function", name, body });
            const r = (F.functions || {})[name];
            // F.checkoutWaits: Stripe takes its time until the test lets it go.
            if (name === "create-checkout" && F.checkoutWaits) {
              await new Promise((go) => (window.__stripeAnswers = go));
            }
            if (r && r.status) {
              return {
                data: null,
                error: {
                  context: new Response(JSON.stringify(r.body), {
                    status: r.status,
                  }),
                },
              };
            }
            // r.lost: the request may have reached the server, but no answer came back (what supabase-js 2.104 returns
            // when fetch itself fails: a FunctionsFetchError whose context is the browser's TypeError).
            if (r && r.lost) {
              return {
                data: null,
                error: Object.assign(
                  new Error("Failed to send a request to the Edge Function"),
                  {
                    name: "FunctionsFetchError",
                    context: new TypeError("Load failed"),
                  },
                ),
              };
            }
            if (name === "create-checkout" && r && r.paid) {
              return { data: r, error: null };
            }
            if (name === "create-checkout") {
              return {
                data: {
                  url: (F.checkoutUrl || "https://checkout.stripe.test/pay/") +
                    (body.signup_id || body.plan_id || body.tournament_id ||
                      (body.pack ? "pack" : "")),
                },
                error: null,
              };
            }
            if (name === "billing-portal") {
              return {
                data: { url: "https://billing.stripe.test/session" },
                error: null,
              };
            }
            return { data: r || { ok: true, refunded: true }, error: null };
          },
        },
        auth: {
          getSession: async () => {
            if (F.slowSession) {
              await new Promise((done) => setTimeout(done, F.slowSession));
            }
            return { data: { session } };
          },
          onAuthStateChange: (cb) => {
            listeners.push(cb);
            return { data: { subscription: { unsubscribe() {} } } };
          },
          signInWithPassword: async ({ email, password }) => {
            record({ type: "auth", name: "signInWithPassword" });
            // F.wrongPassword: what Supabase answers for an unknown email or a wrong password.
            if (F.wrongPassword && password === F.wrongPassword) {
              return {
                data: { session: null },
                error: { message: "Invalid login credentials" },
              };
            }
            session = { access_token: "t", user: { id: F.signInAs, email } };
            listeners.forEach((cb) => cb("SIGNED_IN", session));
            return { data: { session }, error: null };
          },
          signUp: async () => {
            record({ type: "auth", name: "signUp" });
            return { data: { session: null }, error: null };
          },
          // F.resendTooSoon: what Supabase answers within a minute of the last email.
          resend: async ({ type, email }) => {
            record({ type: "auth", name: "resend", for: type, email });
            return {
              data: {},
              error: F.resendTooSoon
                ? {
                  code: "over_email_send_rate_limit",
                  message:
                    "For security purposes, you can only request this after 40 seconds.",
                }
                : null,
            };
          },
          // F.signOutMissing: act like supabase-js 2.49 when the server no longer has the session (a closed account,
          // or a sign-out elsewhere): it returns AuthSessionMissingError and keeps the session.
          signOut: async ({ scope } = {}) => {
            record({ type: "auth", name: "signOut", scope });
            if (F.signOutMissing) {
              return {
                error: {
                  name: "AuthSessionMissingError",
                  message: "Auth session missing!",
                  status: 400,
                },
              };
            }
            session = null;
            listeners.forEach((cb) => cb("SIGNED_OUT", null));
            return { error: null };
          },
          _removeSession: async () => {
            record({ type: "auth", name: "_removeSession" });
            session = null;
            listeners.forEach((cb) => cb("SIGNED_OUT", null));
          },
          signInWithOAuth: async () => ({ error: null }),
          resetPasswordForEmail: async () => ({ data: {}, error: null }),
          updateUser: async () => {
            record({ type: "auth", name: "updateUser" });
            return { data: {}, error: null };
          },
          // Two-step sign-in. F.aal is the session's level (default aal2, so coach fixtures open Club tools straight away);
          // F.factors are the user's authenticator apps. The code 123456 is accepted, anything else is refused.
          mfa: {
            getAuthenticatorAssuranceLevel: async () => {
              const verified = (F.factors || []).some((f) =>
                f.status === "verified"
              );
              return {
                data: {
                  currentLevel: F.aal || "aal2",
                  nextLevel: verified ? "aal2" : F.aal || "aal2",
                },
                error: null,
              };
            },
            listFactors: async () => {
              record({ type: "auth", name: "mfa.listFactors" });
              const all = F.factors || [];
              return {
                data: {
                  all,
                  totp: all.filter((f) =>
                    f.factor_type === "totp" && f.status === "verified"
                  ),
                  phone: [],
                },
                error: null,
              };
            },
            enroll: async (a) => {
              record({ type: "auth", name: "mfa.enroll", args: a });
              const f = {
                id: "factor-" + ((F.factors || []).length + 1),
                factor_type: "totp",
                status: "unverified",
                friendly_name: a.friendlyName,
              };
              (F.factors = F.factors || []).push(f);
              return {
                data: {
                  id: f.id,
                  type: "totp",
                  totp: {
                    qr_code:
                      "data:image/svg+xml;utf-8,<svg xmlns='http://www.w3.org/2000/svg' width='180' height='180'><rect width='180' height='180' fill='%23ddd'/></svg>",
                    secret: "JBSWY3DPEHPK3PXP",
                    uri: "otpauth://totp/test",
                  },
                },
                error: null,
              };
            },
            unenroll: async ({ factorId }) => {
              record({ type: "auth", name: "mfa.unenroll" });
              F.factors = (F.factors || []).filter((f) => f.id !== factorId);
              return { data: { id: factorId }, error: null };
            },
            challengeAndVerify: async ({ factorId, code }) => {
              record({ type: "auth", name: "mfa.challengeAndVerify" });
              if (code !== "123456") {
                return {
                  data: null,
                  error: { message: "Invalid TOTP code entered" },
                };
              }
              // Supabase refuses a code when the challenge and the verify come from different internet addresses.
              if ((F.ipMismatch || 0) > 0) {
                F.ipMismatch--;
                return {
                  data: null,
                  error: {
                    code: "mfa_ip_address_mismatch",
                    status: 422,
                    message: "Challenge and verify IP addresses mismatch.",
                  },
                };
              }
              const f = (F.factors || []).find((x) => x.id === factorId);
              if (f) f.status = "verified";
              F.aal = "aal2";
              listeners.forEach((cb) => cb("MFA_CHALLENGE_VERIFIED", session));
              return { data: { access_token: "t2" }, error: null };
            },
          },
        },
      };
    },
  };
})();
