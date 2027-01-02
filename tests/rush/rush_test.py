#!/usr/bin/env python3
"""Rush test: many players acting at the same moment, against local Postgres.

  pip install "psycopg[binary]"
  python3 tests/rush/rush_test.py            # builds a fresh database called "rush" and runs every scenario

Each scenario opens one connection per player, lines them all up behind a barrier and lets them go at the same
instant, then checks the practice never holds more people than it has spots, the waitlist stays in the order people
tapped, every player ends up with at most one signup, and nobody gets a deadlock or an unexpected error.

Connects as postgres to localhost (PGPASSWORD defaults to "postgres"). Never point this at the real project.
"""
import json
import os
import random
import subprocess
import sys
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager

import psycopg

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DB = os.environ.get("RUSH_DB", "rush")
DSN = f"host=localhost dbname={DB} user=postgres password={os.environ.get('PGPASSWORD', 'postgres')}"
ADMIN_DSN = DSN.replace(f"dbname={DB}", "dbname=postgres")
EXPECTED = ("You are already signed up for this.",)
failures = []


def check(label, ok, detail=""):
    print(("PASS  " if ok else "FAIL  ") + label + (f"  [{detail}]" if detail and not ok else ""))
    if not ok:
        failures.append(label)


def build_database():
    with psycopg.connect(ADMIN_DSN, autocommit=True) as c:
        c.execute(f"drop database if exists {DB} with (force)")
        c.execute(f"create database {DB}")
    # Load the same schema files and profile fixture as the SQL suite.
    schema = subprocess.run([sys.executable, "tests/db_test_sources.py"], cwd=ROOT,
                            check=True, text=True, capture_output=True).stdout
    script = schema + "\\i tests/db/complete_profile.sql\n"
    out = subprocess.run(["psql", "-v", "ON_ERROR_STOP=1", "-q", "-h", "localhost", "-U", "postgres", DB],
                         input=script, text=True, capture_output=True, cwd=ROOT,
                         env={**os.environ, "PGPASSWORD": os.environ.get("PGPASSWORD", "postgres")})
    if out.returncode:
        sys.exit("Could not build the test database:\n" + out.stderr[-2000:])
    with psycopg.connect(DSN, autocommit=True) as c:
        c.execute("update public.settings set drop_in_cents = 1500")
        c.execute("insert into public.plans (id, name, amount_cents, interval, interval_count, practices_per_month) "
                  "values ('11111111-1111-1111-1111-111111111111', 'Monthly', 4500, 'month', 1, 8)")


def players(c, n, members=0, tag="p"):
    """Create n players with complete profiles and accepted agreements; the first `members` get a membership."""
    ids = []
    for i in range(n):
        uid = str(uuid.uuid4())
        c.execute("insert into auth.users (id, email, raw_user_meta_data) values (%s, %s, %s)",
                  (uid, f"{tag}{i}-{uid[:6]}@rush.test", '{"full_name": "Rush Player"}'))
        ids.append(uid)
    c.execute("update public.profiles set code_of_conduct_at = now() where id = any(%s::uuid[])", (ids,))
    c.execute("insert into public.agreement_acceptances (user_id, agreement_id) "
              "select u, a.id from unnest(%s::uuid[]) u, public.current_agreements a on conflict do nothing", (ids,))
    for uid in ids[:members]:
        c.execute("insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end) "
                  "values (%s, '11111111-1111-1111-1111-111111111111', %s, 'active', now() + interval '20 days')",
                  (uid, "sub_" + uid[:8]))
    return ids


def practice(c, field=13, goalie=2, hours_away=30):
    pid = str(uuid.uuid4())
    c.execute("insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) "
              "values (%s, 'Rush test', now() + make_interval(hours => %s), now() + make_interval(hours => %s + 2), "
              "%s, %s, now() - interval '1 hour', now() + make_interval(hours => %s - 2))",
              (pid, hours_away, hours_away, field, goalie, hours_away))
    return pid


LIMITED = "-c application_name=limited"


@contextmanager
def time_limit(seconds):
    """A LIMITED connection still working after this long is canceled, so a request that never ends fails the test
    instead of hanging it. This uses the test's own clock: when the clock checks move Postgres's clock back, its
    statement_timeout ends anything that waits a second for a lock."""
    def stop():
        with psycopg.connect(ADMIN_DSN, autocommit=True) as k:
            k.execute("select pg_cancel_backend(pid) from pg_stat_activity "
                      "where datname = %s and application_name = 'limited'", (DB,))
    timer = threading.Timer(seconds, stop)
    timer.start()
    try:
        yield
    finally:
        timer.cancel()


def all_at_once(jobs):
    """Run each job (a function taking a connection) on its own connection, all released at the same instant."""
    gate = threading.Barrier(len(jobs))
    results = [None] * len(jobs)

    def run(i, job):
        with psycopg.connect(DSN, autocommit=True) as c:
            c.execute("select 1")
            gate.wait()
            try:
                results[i] = ("ok", job(c))
            except psycopg.Error as e:
                results[i] = ("error", (e.diag.message_primary or str(e)).strip())

    threads = [threading.Thread(target=run, args=(i, j)) for i, j in enumerate(jobs)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return results


def as_player(uid, sql, args=()):
    def job(c):
        c.execute("set role authenticated")
        c.execute("select set_config('request.jwt.claim.sub', %s, false)", (uid,))
        row = c.execute(sql, args).fetchone()
        return row[0] if row else None
    return job


def back_to_server(c):
    """Sign a connection that as_player used back out, or practice_roster shows only what that player may see."""
    c.execute("reset role")
    c.execute("select set_config('request.jwt.claim.sub', '', false)")


def as_admin(uid, sql, args=()):
    """Admin actions need two-step sign-in (aal2)."""
    def job(c):
        c.execute("select set_config('request.jwt.claims', '{\"aal\": \"aal2\"}', false)")
        return as_player(uid, sql, args)(c)
    return job


def as_server(sql, args=()):
    def job(c):
        row = c.execute(sql, args).fetchone()
        return row[0] if row else None
    return job


def tap(uid, pid, role="field"):
    return as_player(uid, "select status::text from public.claim_spot(%s, %s)", (pid, role))


def state(c, pid):
    rows = c.execute("""
        select s.user_id::text, s.role, s.status::text, s.created_at,
               (s.status = 'confirmed' or (s.status = 'pending' and s.hold_expires_at > now())) as taken,
               public.owes(s.user_id) as owes
        from public.signups s where s.practice_id = %s order by s.created_at, s.id""", (pid,)).fetchall()
    caps = c.execute("select field_cap, goalie_cap from public.practices where id = %s", (pid,)).fetchone()
    return rows, {"field": caps[0], "goalie": caps[1]}


def problems(results):
    bad = [r[1] for r in results if r[0] == "error" and r[1] not in EXPECTED]
    return bad


def check_practice(label, c, pid, results=(), want_full=True):
    rows, caps = state(c, pid)
    for role in ("field", "goalie"):
        taken = sum(1 for r in rows if r[1] == role and r[4])
        waiting = [r for r in rows if r[1] == role and r[2] == "waitlist"]
        check(f"{label}: {role} never over capacity ({taken} of {caps[role]})", taken <= caps[role])
        # Someone who owes for a practice is passed over until they pay, so a spot can be free while they wait.
        if want_full and any(not r[5] for r in waiting):
            check(f"{label}: nobody waits while a {role} spot is free", taken == caps[role], f"{taken} taken")
    active = [r[0] for r in rows if r[2] in ("pending", "confirmed", "waitlist")]
    check(f"{label}: each player holds at most one place", len(active) == len(set(active)))
    bad = problems(results)
    check(f"{label}: no deadlocks or unexpected errors", not bad, "; ".join(sorted(set(bad)))[:300])
    return rows


# ---------------------------------------------------------------------------------------------------------------------

def scenario_rush(c, n_players=40, members=12):
    label = f"{n_players} players tap Field together for 13 spots"
    pid = practice(c)
    ids = players(c, n_players, members, "rush")
    random.shuffle(ids)
    t0 = time.time()
    results = all_at_once([tap(u, pid) for u in ids])
    took = time.time() - t0
    rows = check_practice(label, c, pid, results)
    taken = [r for r in rows if r[4]]
    waiting = [r for r in rows if r[2] == "waitlist"]
    check(f"{label}: exactly 13 got a spot", len(taken) == 13, str(len(taken)))
    check(f"{label}: the other {n_players - 13} are waitlisted", len(waiting) == n_players - 13, str(len(waiting)))
    check(f"{label}: everyone got an answer", sum(1 for r in results if r[0] == "ok") == n_players)
    places = c.execute("select array_agg(place order by place) from public.practice_roster "
                       "where practice_id = %s and status = 'waitlist'", (pid,)).fetchone()[0] or []
    check(f"{label}: waitlist places run 1 to {n_players - 13} with no gaps", places == list(range(1, n_players - 12)))
    print(f"      ({n_players} simultaneous signups answered in {took:.2f}s)")
    return pid, ids


def scenario_double_tap(c):
    label = "10 players each tap 3 times at once"
    pid = practice(c)
    ids = players(c, 10, 3, "dbl")
    results = all_at_once([tap(u, pid) for u in ids for _ in range(3)])
    rows = check_practice(label, c, pid, results)
    check(f"{label}: exactly one signup each", len(rows) == 10, str(len(rows)))
    check(f"{label}: the extra taps say 'already signed up'",
          sum(1 for r in results if r == ("error", EXPECTED[0])) == 20)


def scenario_dropin_limit(c):
    """The new-player drop-in limit counts across practices, so claims in different months must take turns."""
    label = "10 new players each tap 5 practices, months apart, at once with a limit of 3"
    switch = ("select set_config('tsunami.feature_switch', 'on', false)",
              "update public.settings set features = features || jsonb_build_object('new_player_dropin_cap', %s::boolean)")
    c.execute(switch[0])
    c.execute(switch[1], (True,))
    pids = [practice(c, field=6, hours_away=30 + 24 * 31 * i) for i in range(5)]
    ids = players(c, 10, 0, "limit")
    jobs = [tap(u, pid) for u in ids for pid in pids]
    random.shuffle(jobs)
    results = all_at_once(jobs)
    refused = [r for r in results if r[0] == "error" and r[1].startswith("New players can book 3 drop-in practices")]
    others = [r for r in results if r not in refused]
    counts = c.execute("select count(*) from public.signups where user_id = any(%s::uuid[]) group by user_id",
                       (ids,)).fetchall()
    check(f"{label}: everyone has exactly 3", [n for (n,) in counts] == [3] * 10, str(counts))
    check(f"{label}: the other 20 taps are refused with the reason", len(refused) == 20, str(len(refused)))
    for i, pid in enumerate(pids):
        check_practice(f"{label} (practice {i + 1})", c, pid, others, want_full=False)
    c.execute(switch[1], (False,))


def scenario_roles(c):
    label = "30 field and 6 goalie taps together (13 + 2 spots)"
    pid = practice(c)
    ids = players(c, 36, 10, "role")
    results = all_at_once([tap(u, pid, "goalie" if i < 6 else "field") for i, u in enumerate(ids)])
    rows = check_practice(label, c, pid, results)
    check(f"{label}: 2 goalies and 13 field players in",
          sum(1 for r in rows if r[4] and r[1] == "goalie") == 2 and sum(1 for r in rows if r[4] and r[1] == "field") == 13)


def scenario_churn(c):
    label = "cancels, new taps and the hold timer all at once"
    pid = practice(c, hours_away=30)
    inside = players(c, 13, 13, "in")
    waiting = players(c, 15, 15, "wait")
    for u in inside + waiting:
        as_player(u, "select status::text from public.claim_spot(%s, 'field')", (pid,))(c)
        back_to_server(c)
    leaving = inside[:8]
    newcomers = players(c, 10, 5, "new")
    # As text: many threads adapting their first UUID at once can trip psycopg's lazy type loading.
    sids = {u: c.execute("select id::text from public.signups where practice_id = %s and user_id = %s", (pid, u)).fetchone()[0]
            for u in leaving}
    jobs = [as_server("select public.cancel_signup_db(%s, %s)::text", (sids[u], u)) for u in leaving]
    jobs += [tap(u, pid) for u in newcomers]
    jobs += [as_server("select public.expire_holds()")] * 2
    results = all_at_once(jobs)
    rows = check_practice(label, c, pid, results)
    promoted = [r[0] for r in rows if r[0] in waiting and r[4]]
    check(f"{label}: the first 8 on the waitlist moved up, in order", promoted == waiting[:8], f"{len(promoted)} moved")
    check(f"{label}: newcomers joined the end of the waitlist",
          all(r[2] == "waitlist" for r in rows if r[0] in newcomers))


def expired_full_practice(c, tag):
    """A practice whose 13 spots are all unpaid holds that just expired, with 13 members waiting."""
    pid = practice(c, hours_away=30)
    holders = players(c, 13, 0, tag + "h")
    waiting = players(c, 13, 13, tag + "w")
    for u in holders + waiting:
        as_player(u, "select status::text from public.claim_spot(%s, 'field')", (pid,))(c)
        back_to_server(c)
    c.execute("update public.signups set hold_expires_at = now() - interval '1 second' "
              "where practice_id = %s and status = 'pending'", (pid,))
    return pid, holders, waiting


def scenario_expiry_slow_signup(c):
    """The hold timer runs while a new signup is still being written: the timer must wait for it."""
    label = "hold timer runs while a new signup is mid-way"
    pid, _, _ = expired_full_practice(c, "slow")
    newcomer = players(c, 1, 0, "slow-new")[0]
    with psycopg.connect(DSN) as a:            # a transaction kept open on purpose
        a.execute("set role authenticated")
        a.execute("select set_config('request.jwt.claim.sub', %s, false)", (newcomer,))
        a.execute("select public.claim_spot(%s, 'field')", (pid,))
        done = {}

        def timer():
            with psycopg.connect(DSN, autocommit=True) as b:
                done["n"] = b.execute("select public.expire_holds()").fetchone()[0]
                done["at"] = time.time()
        t = threading.Thread(target=timer)
        t.start()
        time.sleep(1.5)
        waited = "at" not in done
        a.commit()
        t.join()
    check(f"{label}: the timer waited for the signup to finish", waited)
    check_practice(label, c, pid)


def scenario_expiry_race(c, rounds=15):
    label = f"expired holds, 13 new taps and the hold timer together ({rounds} rounds)"
    worst = 0
    errors = []
    for r in range(rounds):
        pid, _, _ = expired_full_practice(c, f"race{r}")
        newcomers = players(c, 13, 0, f"race{r}n")
        jobs = [tap(u, pid) for u in newcomers] + [as_server("select public.expire_holds()")] * 3
        random.shuffle(jobs)
        results = all_at_once(jobs)
        rows, caps = state(c, pid)
        worst = max(worst, sum(1 for x in rows if x[4]))
        errors += problems(results)
    check(f"{label}: never more than 13 in", worst <= 13, f"worst round had {worst}")
    check(f"{label}: no deadlocks or unexpected errors", not errors, "; ".join(sorted(set(errors)))[:300])


def scenario_late_payment(c, rounds=10):
    label = f"a late payment lands while others tap ({rounds} rounds)"
    worst = 0
    errors = []
    outcomes = set()
    for r in range(rounds):
        pid, holders, _ = expired_full_practice(c, f"late{r}")
        sid = c.execute("select id from public.signups where practice_id = %s and user_id = %s",
                        (pid, holders[0])).fetchone()[0]
        newcomers = players(c, 5, 0, f"late{r}n")
        jobs = [tap(u, pid) for u in newcomers] + [as_server("select public.expire_holds()")]
        jobs += [as_server("select public.confirm_paid(%s, %s, %s, 1500, null)::text", (sid, f"pi_late{r}", f"cs_late{r}"))]
        random.shuffle(jobs)
        results = all_at_once(jobs)
        rows, _ = state(c, pid)
        worst = max(worst, sum(1 for x in rows if x[4]))
        errors += problems(results)
        paid = [x[1] for x in results if x[0] == "ok" and isinstance(x[1], str) and x[1].startswith("{")]
        outcomes.update(paid)
    check(f"{label}: never more than 13 in", worst <= 13, f"worst round had {worst}")
    check(f"{label}: no deadlocks or unexpected errors", not errors, "; ".join(sorted(set(errors)))[:300])
    check(f"{label}: the payment was either confirmed or refused as full, never lost",
          all('"ok": true' in o or '"reason": "full"' in o for o in outcomes), "; ".join(sorted(outcomes))[:200])


def scenario_membership_race(c, rounds=8):
    label = f"a membership starts while others tap ({rounds} rounds)"
    worst = 0
    errors = []
    for r in range(rounds):
        pid, _, waiting = expired_full_practice(c, f"mem{r}")
        newcomers = players(c, 6, 0, f"mem{r}n")
        jobs = [tap(u, pid) for u in newcomers]
        jobs += [as_server("select public.membership_activated(%s)", (waiting[0],))]
        jobs += [as_server("select public.expire_holds()")]
        random.shuffle(jobs)
        results = all_at_once(jobs)
        rows, _ = state(c, pid)
        worst = max(worst, sum(1 for x in rows if x[4]))
        errors += problems(results)
    check(f"{label}: never more than 13 in", worst <= 13, f"worst round had {worst}")
    check(f"{label}: no deadlocks or unexpected errors", not errors, "; ".join(sorted(set(errors)))[:300])


def scenario_crossed_waitlist_claims(c):
    """Two claims must not lock their opposite waitlisted member before locking themselves."""
    label = "two practices with crossed waitlists and expired holds"
    a, b = players(c, 2, 2, "crossed")
    p, q = practice(c, 1, 1, 48), practice(c, 1, 1, 48)
    # Both practices and the seven already-used membership places are in the same Pacific month.
    c.execute("update public.practices set "
              "starts_at = (date_trunc('day', starts_at at time zone 'America/Los_Angeles') + interval '12 hours') "
              "at time zone 'America/Los_Angeles', "
              "ends_at = (date_trunc('day', starts_at at time zone 'America/Los_Angeles') + interval '14 hours') "
              "at time zone 'America/Los_Angeles' where id = %s", (p,))
    for i in range(7):
        used = practice(c, 2, 0, 48)
        c.execute("update public.practices set "
                  "starts_at = (select starts_at from public.practices where id = %s) + make_interval(mins => %s), "
                  "ends_at = (select ends_at from public.practices where id = %s) + make_interval(mins => %s) "
                  "where id = %s", (p, i + 1, p, i + 1, used))
        c.execute("insert into public.signups (practice_id, user_id, role, status, paid_via) "
                  "select %s, u, 'field', 'confirmed', 'membership' from unnest(%s::uuid[]) u", (used, [a, b]))
    c.execute("update public.practices set "
              "starts_at = (select starts_at from public.practices where id = %s) + interval '8 minutes', "
              "ends_at = (select ends_at from public.practices where id = %s) + interval '8 minutes' "
              "where id = %s", (p, p, q))
    # Moving a practice moves when its signups open too, so open them again: otherwise, at some times of day, the move
    # puts the opening hours ahead and every claim below is refused.
    c.execute("update public.practices set opens_at = now() - interval '2 hours' where id = any(%s::uuid[])", ([p, q],))
    for holder, pid in zip(players(c, 2, 0, "crossed-hold"), [p, q]):
        tap(holder, pid)(c)
    tap(b, p)(c)
    tap(a, q)(c)
    back_to_server(c)
    c.execute("update public.signups set hold_expires_at = now() - interval '1 second' "
              "where practice_id = any(%s::uuid[]) and status = 'pending'", ([p, q],))
    # Pause after promotion while its bucket is held. Once both claims are waiting on a lock, release them:
    # the old code holds opposite buckets here, whereas the fixed code has one waiting before any promotion.
    c.execute("""
        create function testkit.pause_crossed_promotion() returns trigger language plpgsql as $$
        begin
          perform pg_advisory_xact_lock(917431);
          return null;
        end;
        $$;
        create trigger pause_crossed_promotion after update on public.signups
        for each row when (old.status = 'waitlist' and new.status = 'confirmed')
        execute function testkit.pause_crossed_promotion();
    """)
    c.execute("select pg_advisory_lock(917431)")

    def claim_goalie(uid, pid):
        def job(conn):
            conn.execute("set statement_timeout = '10s'")
            conn.execute("set application_name = 'crossed-waitlist-claim'")
            return tap(uid, pid, "goalie")(conn)
        return job

    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            result = pool.submit(all_at_once, [claim_goalie(a, p), claim_goalie(b, q)])
            try:
                deadline = time.monotonic() + 5
                blocked = 0
                while time.monotonic() < deadline and not result.done():
                    blocked = c.execute(
                        "select count(*) from pg_stat_activity where datname = current_database() "
                        "and application_name = 'crossed-waitlist-claim' and wait_event = 'advisory'").fetchone()[0]
                    if blocked == 2:
                        break
                    time.sleep(0.01)
                check(f"{label}: both claims overlapped at the bucket locks", blocked == 2)
            finally:
                c.execute("select pg_advisory_unlock(917431)")
            results = result.result()
    finally:
        c.execute("drop trigger pause_crossed_promotion on public.signups")
        c.execute("drop function testkit.pause_crossed_promotion()")
    check(f"{label}: both claims succeeded", all(r[0] == "ok" for r in results), str(results))
    for pid, waiter in [(p, b), (q, a)]:
        check_practice(label, c, pid, results)
        promoted = c.execute("select status in ('pending', 'confirmed') and promoted_at is not null from public.signups "
                             "where practice_id = %s and user_id = %s", (pid, waiter)).fetchone()[0]
        check(f"{label}: the waitlisted member was promoted", promoted)
    for uid in [a, b]:
        covered = c.execute("select count(*) from public.signups where user_id = %s "
                            "and status = 'confirmed' and paid_via = 'membership'", (uid,)).fetchone()[0]
        check(f"{label}: each member uses exactly their eighth covered practice", covered == 8, str(covered))


def scenario_subscription_race(c, rounds=12):
    """Stripe sends customer.subscription.created and .updated for a new member within the same second."""
    label = f"two Stripe events save a new member's subscription at once ({rounds} rounds)"
    errors, wrong = [], []
    for r in range(rounds):
        uid = players(c, 1, 0, f"subr{r}")[0]
        sub_id = f"sub_race{r}_{uid[:6]}"
        call = ("select public.apply_subscription(%s, null, '11111111-1111-1111-1111-111111111111', %s, 'active', "
                "now() + interval '30 days', false)::text")
        results = all_at_once([as_server(call, (uid, sub_id)) for _ in range(3)])
        errors += [x[1] for x in results if x[0] == "error"]
        row = c.execute("select count(*), max(status::text), max(stripe_subscription_id) from public.memberships "
                        "where user_id = %s", (uid,)).fetchone()
        if row != (1, "active", sub_id):
            wrong.append(str(row))
    check(f"{label}: no errors", not errors, "; ".join(sorted(set(errors)))[:300])
    check(f"{label}: one active membership each", not wrong, "; ".join(wrong)[:300])


def scenario_once_duplicate(c, rounds=8):
    """The same one-time membership payment delivered twice at the same moment must count once."""
    label = f"one annual payment delivered twice at once ({rounds} rounds)"
    c.execute("insert into public.plans (id, name, amount_cents, interval, interval_count, practices_per_month, billing, "
              "duration_days) values ('22222222-2222-2222-2222-222222222222', 'Annual once', 46000, 'year', 1, 8, 'once', "
              "365) on conflict (id) do nothing")
    errors, wrong = [], []
    for r in range(rounds):
        uid = players(c, 1, 0, f"once{r}")[0]
        # Half the rounds start from a membership that has already ended, so a row exists to lock.
        if r % 2:
            c.execute("insert into public.memberships (user_id, plan_id, status, current_period_end, source) "
                      "values (%s, '11111111-1111-1111-1111-111111111111', 'canceled', now() - interval '3 days', 'stripe')",
                      (uid,))
        call = ("select public.record_membership_once(%s, null, '22222222-2222-2222-2222-222222222222', %s, %s, 46000, "
                "null)::text")
        results = all_at_once([as_server(call, (uid, f"cs_once{r}", f"pi_once{r}")) for _ in range(2)])
        errors += [x[1] for x in results if x[0] == "error"]
        days = c.execute("select round(extract(epoch from current_period_end - now()) / 86400) from public.memberships "
                         "where user_id = %s", (uid,)).fetchone()[0]
        paid = c.execute("select count(*) from public.payments where stripe_id = %s", (f"pi_once{r}",)).fetchone()[0]
        if days is None or not 364 <= days <= 365 or paid != 1:
            wrong.append(f"round {r}: {days} days, {paid} payment(s)")
    check(f"{label}: no errors", not errors, "; ".join(sorted(set(errors)))[:300])
    check(f"{label}: one year and one payment, never two", not wrong, "; ".join(wrong)[:300])


def scenario_recurring_checkout_race(c, rounds=8):
    """One player taps two renewing memberships in several tabs at once."""
    label = f"one player opens six membership Checkouts at once ({rounds} rounds)"
    monthly = "11111111-1111-1111-1111-111111111111"
    quarterly = "33333333-3333-3333-3333-333333333333"
    c.execute("insert into public.plans (id, name, amount_cents, interval, interval_count, practices_per_month) "
              "values (%s, 'Quarterly', 12500, 'month', 3, 8) on conflict (id) do nothing", (quarterly,))
    errors, wrong = [], []
    for r in range(rounds):
        uid = players(c, 1, 0, f"rc{r}")[0]
        jobs = []
        for plan in (monthly, quarterly) * 3:
            terms = c.execute("select public.membership_purchase_terms(%s, %s)::text", (uid, plan)).fetchone()[0]
            jobs.append(as_server("select public.reserve_recurring_checkout(%s, %s, %s, '{}') ->> 'id'", (uid, plan, terms)))
        results = all_at_once(jobs)
        errors += [x[1] for x in results if x[0] == "error"]
        ids = {x[1] for x in results if x[0] == "ok"}
        if len(ids) != 1 or None in ids:
            wrong.append(f"round {r}: {ids}")
    check(f"{label}: no errors", not errors, "; ".join(sorted(set(errors)))[:300])
    check(f"{label}: every tab gets the same one", not wrong, "; ".join(wrong)[:300])


def scenario_pack_refund_race(c, rounds=12):
    """An admin refunds a bootcamp pack while its owner books bootcamps with it."""
    label = f"a pack is refunded while its owner books with it ({rounds} rounds)"
    admin = players(c, 1, 0, "packadmin")[0]
    c.execute("update public.profiles set role = 'admin' where id = %s", (admin,))
    camps = [c.execute("insert into public.practices (kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap) "
                       "values ('bootcamp', %s, 'Rush test', now() + make_interval(days => %s), "
                       "now() + make_interval(days => %s, hours => 2), 3000, 100, 0) returning id::text",
                       (f"Rush bootcamp {i}", 3 + i, 3 + i)).fetchone()[0] for i in range(5)]
    allowed = ("These bootcamp credits are no longer available. Please try booking again.",
               "Every session of this pack is used or booked, so there is nothing to refund.")
    errors, wrong = [], []
    for r in range(rounds):
        uid = players(c, 1, 0, f"pack{r}")[0]
        pack = c.execute("select public.start_pack_purchase(%s) ->> 'id'", (uid,)).fetchone()[0]
        c.execute("select public.complete_pack_purchase(%s, %s, null, 6500, null)", (pack, f"pi_rush_pack{r}"))
        jobs = [tap(uid, camp) for camp in camps]
        jobs.append(as_server("select public.pack_refund_plan(%s, %s)::text", (pack, admin)))
        random.shuffle(jobs)
        errors += [x[1] for x in all_at_once(jobs) if x[0] == "error" and x[1] not in allowed]
        spent, held, cents = c.execute(
            "select (select count(*) from public.signups s where s.credit_id = p.credit_id and s.status = 'confirmed'), "
            "coalesce(p.refund_plan_sessions, 0), p.refund_plan_cents from public.pack_purchases p where p.id = %s", (pack,)).fetchone()
        if (held and spent + held != 4) or spent > 4:
            wrong.append(f"round {r}: {spent} booked and {held} refunded of 4")
        if held:
            done = c.execute("select public.record_pack_refund(%s, %s, %s, %s)", (pack, admin, f"re_rush_pack{r}", cents)).fetchone()[0]
            if done["sessions"] != held:
                wrong.append(f"round {r}: planned {held}, took back {done['sessions']}")
    check(f"{label}: no deadlocks or unexpected errors", not errors, "; ".join(sorted(set(errors)))[:300])
    check(f"{label}: no session is both booked and refunded", not wrong, "; ".join(wrong)[:300])


def scenario_credit_two_months(c, rounds=12):
    """A waitlisted spot opens while its player books something in another month, with one credit between the two."""
    label = f"one credit, a waitlist spot and a booking in another month ({rounds} rounds)"
    admin = players(c, 1, 0, "creditadmin")[0]
    c.execute("update public.profiles set role = 'admin' where id = %s", (admin,))
    # Either side of the next month's start in San Francisco. Signups open early enough for both.
    opens = "now() - interval '1 day'"
    month = "(date_trunc('month', now() at time zone 'America/Los_Angeles') + interval '2 months') at time zone 'America/Los_Angeles'"
    allowed = ("That credit was just used or taken back. Please try booking again.",)
    errors, wrong = [], []
    for r in range(rounds):
        holder, uid = players(c, 2, 0, f"credit{r}")
        first, second = [c.execute(
            "insert into public.practices (title, starts_at, ends_at, field_cap, goalie_cap, opens_at) "
            f"values ('Credit {r}', {month} + %s::interval, {month} + %s::interval + interval '2 hours', 1, 1, {opens}) "
            "returning id::text", (d, d)).fetchone()[0] for d in ("-1 day", "1 day")]
        spot = c.execute("insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents) "
                         "values (%s, %s, 'field', 'confirmed', 'manual', 0) returning id::text", (first, holder)).fetchone()[0]
        c.execute("insert into public.signups (practice_id, user_id, role, status, amount_cents) "
                  "values (%s, %s, 'field', 'waitlist', 0)", (first, uid))
        c.execute("insert into public.credits (user_id, kinds, granted, note) values (%s, '{practice}', 1, 'Rush test')", (uid,))
        results = all_at_once([tap(uid, second), as_server("select public.cancel_signup_db(%s, %s, true)::text", (spot, admin))])
        errors += [x[1] for x in results if x[0] == "error" and x[1] not in allowed]
        used = c.execute("select count(*) from public.signups where user_id = %s and paid_via = 'credit'", (uid,)).fetchone()[0]
        if used != 1:
            wrong.append(f"round {r}: {used} bookings")
    check(f"{label}: no deadlocks or unexpected errors", not errors, "; ".join(sorted(set(errors)))[:300])
    check(f"{label}: the credit pays for one of them", not wrong, "; ".join(wrong)[:300])


def scenario_card_and_credit(c, rounds=25):
    """A card payment arrives while account credit is being used on the same spot."""
    label = f"a card payment and account credit for one spot ({rounds} rounds)"
    errors, wrong = [], []
    for r in range(rounds):
        uid = players(c, 1, 0, f"both{r}")[0]
        pid = practice(c)
        c.execute("insert into public.account_credit (user_id, cents, reason, note) values (%s, 1500, 'added', 'Rush test')", (uid,))
        spot = c.execute("insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at) "
                         "values (%s, %s, 'field', 'pending', 1500, now() + interval '20 minutes') returning id::text",
                         (pid, uid)).fetchone()[0]
        pay = as_server("select public.confirm_paid(%s, %s, null, 1500, null)::text", (spot, f"pi_rush_both{r}"))
        credit = as_server("select public.use_account_credit(%s)::text", (spot,))
        errors += [x[1] for x in all_at_once([pay, credit, credit, pay]) if x[0] == "error"]
        status = c.execute("select status from public.signups where id = %s", (spot,)).fetchone()[0]
        if status != "confirmed":
            wrong.append(f"round {r}: {status}")
    check(f"{label}: no deadlocks or unexpected errors", not errors, "; ".join(sorted(set(errors)))[:300])
    check(f"{label}: the spot is theirs", not wrong, "; ".join(wrong)[:300])


def cancelled_stripe_signup(c, uid, suffix, hours_away):
    pid = practice(c, hours_away=hours_away)
    pi, re_id = f"pi_rush_{suffix}", f"re_rush_{suffix}"
    sid = c.execute("insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, stripe_payment_intent) "
                    "values (%s, %s, 'field', 'confirmed', 'stripe', 1500, %s) returning id::text", (pid, uid, pi)).fetchone()[0]
    c.execute("insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id) "
              "values (%s, %s, 'drop_in', 'Practice', 1500, %s)", (uid, sid, pi))
    c.execute("update public.signups set status = 'cancelled', cancelled_at = now(), refund_pct = 100 where id = %s", (sid,))
    return sid, pi, re_id


def scenario_failed_refund_blocks_late_recording(c):
    label = "a late success recorder waits for an in-progress refund failure"
    uid = players(c, 1, 0, "refundwaiting")[0]
    for i, (name, sql) in enumerate((
        ("signup reply", "select public.record_refund(%s, %s, 1500, true)"),
        ("webhook", "select public.record_refund_for_intent(%s, %s, 1500)"),
    )):
        sid, pi, re_id = cancelled_stripe_signup(c, uid, f"waiting{i}", 144 + i * 3)
        c.execute("select public.record_refund(%s, %s, 1500, true)", (sid, re_id))
        with psycopg.connect(DSN, autocommit=True, connect_timeout=5,
                             options="-c statement_timeout=10000") as recorder, ThreadPoolExecutor(max_workers=1) as worker:
            recorder_pid = recorder.info.backend_pid
            with c.transaction():
                # Without the fix the recorder reaches the signup lock after deciding the refund succeeded.
                # With the fix it waits on the payment lock before making that decision.
                c.execute("select id from public.payments where stripe_id = %s for no key update", (pi,))
                c.execute("select id from public.signups where id = %s for no key update", (sid,))
                result = worker.submit(recorder.execute, sql, (sid if name == "signup reply" else pi, re_id))
                deadline = time.monotonic() + 5
                blocked = False
                while not result.done() and time.monotonic() < deadline:
                    blocked = c.execute("select %s = any(pg_blocking_pids(%s))",
                                        (c.info.backend_pid, recorder_pid)).fetchone()[0]
                    if blocked:
                        break
                    time.sleep(0.01)
                check(f"{label}: {name} was blocked", blocked)
                c.execute("select public.record_refund_failed(%s, %s, 1500, 'declined', '{}')", (re_id, pi))
            result.result()
        state = c.execute(
            "select s.refunded_at is null and s.refund_id is null and s.refund_status = 'failed', "
            "public.refunded_so_far(%s), (select count(*) from public.refunds_due(s.id)) "
            "from public.signups s where s.id = %s", (pi, sid)).fetchone()
        check(f"{label}: {name} leaves the reversal in place", state == (True, 0, 0), str(state))


def scenario_refund_fails_while_recorded(c, rounds=25):
    """Stripe says a refund failed, twice, while two other calls are still recording it."""
    label = f"a refund fails while it is being recorded ({rounds} rounds)"
    uid = players(c, 1, 0, "refundfail")[0]
    errors, wrong = [], []
    for r in range(rounds):
        sid, pi, re_id = cancelled_stripe_signup(c, uid, f"fail{r}", 48 + r * 3)
        failed = as_server("select public.record_refund_failed(%s, %s, 1500, 'declined', '{}')", (re_id, pi))
        jobs = [failed, failed,
                as_server("select public.record_refund(%s, %s, 1500, true)", (sid, re_id)),
                as_server("select public.record_refund_for_intent(%s, %s, 1500)", (pi, re_id))]
        random.shuffle(jobs)
        errors += [x[1] for x in all_at_once(jobs) if x[0] == "error"]
        back, lines, marked, due = c.execute(
            "select public.refunded_so_far(%s), (select count(*) from public.payments where refund_for = %s), "
            "(select refunded_at is not null from public.signups where id = %s), (select count(*) from public.refunds_due(%s))",
            (pi, pi, sid, sid)).fetchone()
        if (back, lines, marked, due) != (0, 2, False, 0):
            wrong.append(f"round {r}: {back} back in {lines} lines, marked {marked}, {due} due")
    check(f"{label}: no deadlocks or errors", not errors, "; ".join(sorted(set(errors)))[:300])
    check(f"{label}: it is undone exactly once, and not due again", not wrong, "; ".join(wrong)[:300])


def scenario_pack_refund_fails(c, rounds=25):
    """Stripe says a pack's refunds failed while an admin is giving the pack back another way."""
    label = f"a pack's card refunds fail while it is refunded again ({rounds} rounds)"
    admin = players(c, 1, 0, "failadmin")[0]
    c.execute("update public.profiles set role = 'admin' where id = %s", (admin,))
    # The pack is only on sale while a bootcamp is scheduled.
    c.execute("insert into public.practices (kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap) values "
              "('bootcamp', 'Rush bootcamp', 'Rush test', now() + interval '20 days', now() + interval '20 days 2 hours', 3000, 100, 0)")
    errors, wrong = [], []
    for r in range(rounds):
        uid, pi = players(c, 1, 0, f"failpack{r}")[0], f"pi_rush_failpack{r}"
        pack = c.execute("select public.start_pack_purchase(%s) ->> 'id'", (uid,)).fetchone()[0]
        c.execute("select public.complete_pack_purchase(%s, %s, null, 6500, null)", (pack, pi))
        # Two earlier card refunds, made by hand in Stripe, that fail now.
        jobs = [as_server("select public.record_refund_failed(%s, %s, 500, 'declined', '{}')", (f"re_rush_failpack{r}_{i}", pi))
                for i in (0, 1, 0, 1)]
        jobs.append(as_admin(admin, "select public.coach_refund_pack_as_credit(%s)", (pack,)))
        random.shuffle(jobs)
        errors += [x[1] for x in all_at_once(jobs) if x[0] == "error"]
        status, lines, total = c.execute(
            "select (select status from public.pack_purchases where id = %s), count(*), coalesce(sum(amount_cents), 0) "
            "from public.payments where refund_for = %s", (pack, pi)).fetchone()
        if (status, lines, total) != ("refunded", 4, 0):
            wrong.append(f"round {r}: {status}, {lines} lines adding up to {total}")
    check(f"{label}: no deadlocks or errors", not errors, "; ".join(sorted(set(errors)))[:300])
    check(f"{label}: each failure is undone exactly once", not wrong, "; ".join(wrong)[:300])


def scenario_close_while_booking(c):
    """Someone closes their account on one device while a booking for it is being saved on another. One starts and is
    kept open until the other waits for it, each way around."""
    label = "an account closes while it books"
    admin = players(c, 1, 0, "closeadmin")[0]
    c.execute("update public.profiles set role = 'admin' where id = %s", (admin,))
    # The pack is only on sale while there is a bootcamp to come.
    c.execute("insert into public.practices (kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap) "
              "values ('bootcamp', 'Rush closing', 'Rush test', now() + interval '9 days', "
              "now() + interval '9 days 2 hours', 3000, 100, 0)")

    def at_check_in(uid):
        soon, before = practice(c), practice(c)
        c.execute("update public.practices set starts_at = now() + interval '10 minutes', "
                  "ends_at = now() + interval '2 hours', cancel_by = now() where id = %s", (soon,))
        c.execute("update public.practices set starts_at = now() - interval '9 days', "
                  "ends_at = now() - interval '9 days' + interval '2 hours' where id = %s", (before,))
        c.execute("insert into public.signups (practice_id, user_id, role, status, paid_via, checked_in_at) "
                  "values (%s, %s, 'field', 'confirmed', 'manual', now() - interval '9 days')", (before, uid))
        return as_admin(admin, "select public.coach_add_player(%s, %s, 'field')::text", (soon, uid))

    ways = {
        "a practice": (lambda uid: tap(uid, practice(c)), "You're signed up for 1 upcoming session."),
        "a bootcamp pack": (lambda uid: as_server("select public.start_pack_purchase(%s) ->> 'problem'", (uid,)),
                            "You have a bootcamp pack you haven't finished paying for."),
        "added at check-in": (at_check_in, "You're signed up for 1 upcoming session."),
    }

    def overlap(first, second):
        """Starts second once first has done everything but commit. Returns both results, and whether second waited."""
        with psycopg.connect(DSN) as one, psycopg.connect(DSN, autocommit=True) as two:
            results = {"first": first(one)}

            def run():
                try:
                    results["second"] = second(two)
                except psycopg.Error as e:
                    results["second"] = "refused: " + e.diag.message_primary
            t = threading.Thread(target=run)
            t.start()
            deadline, waited = time.monotonic() + 5, False
            while t.is_alive() and not waited and time.monotonic() < deadline:
                waited = c.execute("select cardinality(pg_blocking_pids(%s)) > 0", (two.info.backend_pid,)).fetchone()[0]
                time.sleep(0.01)
            one.commit()
            t.join()
        return results, waited

    for name, (way, blocker) in ways.items():
        for closes_first in (True, False):
            uid = players(c, 1, 0, "closing")[0]
            book, close = way(uid), as_server("select public.close_account(%s)::text", (uid,))
            results, waited = overlap(*((close, book) if closes_first else (book, close)))
            closed, kept = c.execute(
                "select p.closed_at is not null, exists (select 1 from public.signups s where s.user_id = p.id "
                "and s.status in ('pending', 'confirmed', 'waitlist') and s.checked_in_at is null) or exists (select 1 "
                "from public.pack_purchases k where k.user_id = p.id and k.status = 'pending') "
                "from public.profiles p where p.id = %s", (uid,)).fetchone()
            turn = f"{label}, {name}, " + ("closing first" if closes_first else "booking first")
            check(f"{turn}: the second waited for the first", waited, str(results))
            check(f"{turn}: " + ("nothing is booked" if closes_first else "the account stays open"),
                  closed == closes_first and kept != closes_first, str(results))
            said = str(results.get("second"))
            check(f"{turn}: the second is told why", said.removeprefix("refused: ") in
                  ("Sign in first.", "No account for that player.") if closes_first else blocker in said, said)


def scenario_close_while_given_credit(c, rounds=25):
    """Someone with a booking tries to close their account while the board gives them a credit."""
    label = f"an account closes while it's given a credit ({rounds} rounds)"
    admin, stuck = players(c, 1, 0, "giveadmin")[0], []
    c.execute("update public.profiles set role = 'admin' where id = %s", (admin,))
    for r in range(rounds):
        uid = players(c, 1, 0, f"give{r}")[0]
        c.execute("insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents) "
                  "values (%s, %s, 'field', 'confirmed', 'comp', 0)", (practice(c), uid))
        close = as_server("select public.close_account(%s)::text", (uid,))
        give = as_admin(admin, "select (public.coach_grant_credits(%s, '{practice}', 1, null, 'x')).id::text", (uid,))
        stuck += [x[1] for x in all_at_once([close, give, close, give]) if "deadlock" in str(x[1])]
    check(f"{label}: neither stops the other", not stuck, f"{len(stuck)} deadlocks")


def scenario_settling(c, rounds=25):
    """Settling what someone owes lets the waitlists they are on move again, so it reaches other practices too."""
    label = "An admin settles what someone owes while another gives them a credit"
    admin = players(c, 1, 0, "settleadmin")[0]
    c.execute("update public.profiles set role = 'admin' where id = %s", (admin,))
    bad = []
    for n in range(rounds):
        u, other = players(c, 2, 0, f"settle{n}")
        owed, full = sorted((practice(c, 4, 1, 30), practice(c, 1, 1, 54)), reverse=True)
        c.execute("insert into public.signups (practice_id, user_id, role, status, amount_cents, owed_since) "
                  "values (%s, %s, 'field', 'confirmed', 1500, now())", (owed, u))
        c.execute("insert into public.signups (practice_id, user_id, role, status) values (%s, %s, 'field', 'waitlist')",
                  (full, u))
        sid = c.execute("select id::text from public.signups where practice_id = %s and user_id = %s",
                        (owed, u)).fetchone()[0]
        grant = as_admin(admin, "select public.coach_grant_credits(%s, '{practice}', 1, null, 'x')::text", (other,))
        settle = [as_server("select public.cancel_signup_db(%s, %s, true)::text", (sid, admin)),
                  as_server("select public.confirm_paid(%s, %s, null, 1500, null)::text", (sid, f"pi_settle{n}")),
                  as_admin(admin, "select public.coach_waive_owed(%s)", (sid,))][n % 3]
        bad += [x[1] for x in all_at_once([settle, grant, grant, grant]) if x[0] == "error"]
    check(f"{label}: neither stops the other", not bad, str(bad[:2])[:300])


def scenario_owed_meanwhile(c):
    """A held spot becomes an owed one just as their account credit pays for it. That can move a waitlist at another
    practice, which has to be locked in order even though nothing pointed to it at the start."""
    label = "A held spot becomes an owed one while account credit pays for it"
    admin, u = players(c, 1, 0, "owedadmin")[0], players(c, 1, 0, "owed")[0]
    c.execute("update public.profiles set role = 'admin' where id = %s", (admin,))
    other, held = sorted((practice(c, 1, 1, 54), practice(c, 4, 1, 30)))
    c.execute("insert into public.account_credit (user_id, cents, reason, note) values (%s, 9000, 'added', 'x')", (u,))
    c.execute("insert into public.signups (practice_id, user_id, role, status) values (%s, %s, 'field', 'waitlist')",
              (other, u))
    sid = c.execute("insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at) "
                    "values (%s, %s, 'field', 'pending', 1500, now() + interval '20 minutes') returning id::text",
                    (held, u)).fetchone()[0]
    said = {}

    def waits(k):
        for _ in range(500):
            if c.execute("select cardinality(pg_blocking_pids(%s)) > 0", (k.info.backend_pid,)).fetchone()[0]:
                return True
            time.sleep(0.01)
        return False

    def run(name, job):
        def go():
            try:
                said[name] = job()
            except psycopg.Error as e:
                said[name] = f"error: {e.diag.message_primary}"
        t = threading.Thread(target=go)
        t.start()
        return t

    with (time_limit(20), psycopg.connect(DSN) as door,
          psycopg.connect(DSN, autocommit=True, options=LIMITED) as credit,
          psycopg.connect(DSN, options=LIMITED) as both):
        door.execute("select 1 from public.practices where id = %s for update", (held,))
        door.execute("update public.signups set status = 'confirmed', owed_since = now(), hold_expires_at = null "
                     "where id = %s", (sid,))
        paying = run("credit", lambda: credit.execute("select public.use_account_credit(%s)", (sid,)).fetchone()[0])
        queued = waits(credit)
        both.execute("select 1 from public.practices where id = %s for update", (other,))
        door.commit()
        reached = waits(credit) and not c.execute(
            "select %s = any (pg_blocking_pids(%s))", (door.info.backend_pid, credit.info.backend_pid)).fetchone()[0]
        locking = run("both", lambda: both.execute("select 1 from public.practices where id = %s for update",
                                                   (held,)).fetchone()[0])
        locking.join()
        both.rollback()
        paying.join()
    check(f"{label}: they met", queued and reached)
    check(f"{label}: neither stops the other", said.get("both") == 1 and isinstance(said.get("credit"), dict), str(said))
    check(f"{label}: and it's paid", c.execute("select paid_via from public.signups where id = %s", (sid,)).fetchone()[0]
          == "credit_account")


def scenario_two_waitlists(c):
    """Holds run out at two practices at once. Filling both waitlists takes everyone's turn in one order, as booking
    does, so someone booking a third practice can't be waiting for the other half."""
    label = "Two waitlists are filled while someone books another practice"
    u, v, a, b = players(c, 4, 0, "twolists")
    place, turn = [practice(c, 1, 1, 200), practice(c, 1, 1, 201)], {}
    day = c.execute("select starts_at from public.practices where id = %s", (place[0],)).fetchone()[0]
    for who in (u, v):
        turn[who] = c.execute("select hashtextextended(%s || ':' || to_char(%s at time zone 'America/Los_Angeles', "
                              "'YYYY-MM'), 0)", (who, day)).fetchone()[0]
    low, high = sorted((u, v), key=turn.get)
    for pid, holder, waiter in ((place[0], a, high), (place[1], b, low)):
        c.execute("insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at) "
                  "values (%s, %s, 'field', 'pending', 1500, now() - interval '1 second')", (pid, holder))
        c.execute("insert into public.signups (practice_id, user_id, role, status) values (%s, %s, 'field', 'waitlist')",
                  (pid, waiter))
    said = {}
    with (time_limit(20), psycopg.connect(DSN, options=LIMITED) as booking,
          psycopg.connect(DSN, autocommit=True, options=LIMITED) as timer):
        booking.execute("select public.lock_membership_bucket(%s, %s)", (low, day))

        def run():
            try:
                said["timer"] = timer.execute("select public.expire_holds()").fetchone()[0]
            except psycopg.Error as e:
                said["timer"] = f"error: {e.diag.message_primary}"
        t = threading.Thread(target=run)
        t.start()
        for _ in range(500):
            if c.execute("select cardinality(pg_blocking_pids(%s)) > 0", (timer.info.backend_pid,)).fetchone()[0]:
                break
            time.sleep(0.01)
        try:
            booking.execute("select public.lock_membership_bucket(%s, %s)", (high, day))
            said["booking"] = "ok"
        except psycopg.Error as e:
            said["booking"] = f"error: {e.diag.message_primary}"
        booking.rollback()
        t.join()
    check(f"{label}: neither stops the other", said == {"booking": "ok", "timer": 2}, str(said))


def scenario_teamup_copy(c):
    """The copy from TeamUp frees spots at several practices at once. It takes the practices in id order, as everything
    else does, so while the first one is busy it must not be holding the second."""
    gone, waiting = players(c, 2, 0, "copy"), players(c, 2, 0, "copywait")
    # The person brought up to date first has the practice that comes last.
    last, first = places = sorted((practice(c, 1, 1, 100), practice(c, 1, 1, 200)), reverse=True)
    events = []
    for i, pid in enumerate(places):
        c.execute("insert into teamup.customers (id, email, linked_user) values (%s, %s, %s)",
                  (f"{i}{str(uuid.uuid4())[1:]}", f"copy{i}@example.test", gone[i]))
        c.execute("insert into public.signups (practice_id, user_id, role, status, paid_via, from_teamup) "
                  "values (%s, %s, 'field', 'confirmed', 'teamup', true)", (pid, gone[i]))
        c.execute("insert into public.signups (practice_id, user_id, role, status) values (%s, %s, 'field', 'waitlist')",
                  (pid, waiting[i]))
        at, ends = c.execute("select starts_at::text, ends_at::text from public.practices where id = %s", (pid,)).fetchone()
        c.execute("insert into teamup.attendances (email, customer_name, starts_at, class_type, status, teamup_id, "
                  "event_id, practice_id, role, missing_since) values (%s, 'Copy', %s, 'Practice', 'registered', %s, %s, %s, "
                  "'field', now() - interval '2 minutes')",   # so this is the second answer without them
                  (f"copy{i}@example.test", at, i + 1, i + 1, pid))
        events.append({"id": i + 1, "class_type": "Practice", "starts_at": at, "ends_at": ends})
    c.execute("update teamup.copy set on_at = now(), covers_from = now(), tried_at = clock_timestamp() where true")
    copy = as_server("select public.teamup_copy_apply((select tried_at::text from teamup.copy), now() - interval '1 day', "
                     "now() + interval '60 days', %s::jsonb, '[]')::text", (json.dumps(events),))
    free = False
    with psycopg.connect(DSN) as busy, ThreadPoolExecutor(1) as pool:
        busy.execute("select 1 from public.practices where id = %s for update", (first,))
        running = pool.submit(lambda: all_at_once([copy])[0])
        for _ in range(100):   # until the copy waits for the first practice
            if c.execute("select exists (select 1 from pg_stat_activity where datname = %s and wait_event_type = 'Lock' "
                         "and query like '%%teamup_copy_apply%%' and pid <> pg_backend_pid())", (DB,)).fetchone()[0]:
                try:
                    c.execute("select 1 from public.practices where id = %s for update nowait", (last,))
                    free = True
                except psycopg.errors.LockNotAvailable:
                    pass
                break
            time.sleep(0.03)
        busy.commit()
        result = running.result()
    freed = c.execute("select count(*) from public.signups where user_id = any(%s::uuid[]) and status = 'cancelled'",
                      (gone,)).fetchone()[0]
    c.execute("update teamup.copy set on_at = null where true")
    check("TeamUp's copy takes practices in the same order as everyone else", free and result[0] == "ok" and freed == 2,
          f"{free} {result} {freed}"[:300])


def scenario_teamup_connect(c):
    """Connecting an account to someone in TeamUp changes their spots. It takes the practices before their TeamUp record,
    as the copy does, so while a practice is busy it must not be holding the record."""
    user = players(c, 1, 0, "connect")[0]
    pid, person = practice(c, 2, 1, 120), str(uuid.uuid4())
    c.execute("insert into teamup.customers (id, email) values (%s, 'connect@example.test')", (person,))
    c.execute("insert into teamup.attendances (email, customer_name, starts_at, class_type, status, practice_id, role) "
              "select 'connect@example.test', 'Connect', starts_at, 'Practice', 'registered', id, 'field' "
              "from public.practices where id = %s", (pid,))
    connect = as_server("select teamup.link(%s, %s, null)::text", (person, user))
    free = False
    with psycopg.connect(DSN) as busy, ThreadPoolExecutor(1) as pool:
        busy.execute("select 1 from public.practices where id = %s for update", (pid,))
        running = pool.submit(lambda: all_at_once([connect])[0])
        for _ in range(100):   # until connecting waits for the practice
            if c.execute("select exists (select 1 from pg_stat_activity where datname = %s and wait_event_type = 'Lock' "
                         "and query like '%%teamup.link%%' and pid <> pg_backend_pid())", (DB,)).fetchone()[0]:
                try:
                    c.execute("select 1 from teamup.customers where id = %s for update nowait", (person,))
                    free = True
                except psycopg.errors.LockNotAvailable:
                    pass
                break
            time.sleep(0.03)
        busy.commit()
        result = running.result()
    spots = c.execute("select count(*) from public.signups where user_id = %s and practice_id = %s and status = 'confirmed'",
                      (user, pid)).fetchone()[0]
    check("Connecting an account to TeamUp takes practices first, as the copy does",
          free and result[0] == "ok" and spots == 1, f"{free} {result} {spots}"[:300])


def scenario_teamup_exception(c):
    """Letting a player sign up here again can give them a spot they waited for. Like closing an account, it takes the
    practices before the profile, so while a practice is busy it must not be holding the profile."""
    user, admin = players(c, 2, 0, "exception")
    c.execute("update public.profiles set role = 'admin' where id = %s", (admin,))
    pid = practice(c, 2, 1, 120)
    c.execute("insert into public.signups (practice_id, user_id, role, status) values (%s, %s, 'field', 'waitlist')",
              (pid, user))
    allow = as_admin(admin, "select public.coach_set_teamup_exception(%s, true)::text", (user,))
    free = False
    with psycopg.connect(DSN) as busy, ThreadPoolExecutor(1) as pool:
        busy.execute("select 1 from public.practices where id = %s for update", (pid,))
        running = pool.submit(lambda: all_at_once([allow])[0])
        for _ in range(100):   # until it waits for the practice
            if c.execute("select exists (select 1 from pg_stat_activity where datname = %s and wait_event_type = 'Lock' "
                         "and query like '%%coach_set_teamup_exception%%' and pid <> pg_backend_pid())",
                         (DB,)).fetchone()[0]:
                try:
                    c.execute("select 1 from public.profiles where id = %s for update nowait", (user,))
                    free = True
                except psycopg.errors.LockNotAvailable:
                    pass
                break
            time.sleep(0.03)
        busy.commit()
        result = running.result()
    waiting = c.execute("select count(*) from public.signups where user_id = %s and practice_id = %s and "
                        "status = 'waitlist'", (user, pid)).fetchone()[0]
    c.execute("delete from public.teamup_exceptions where user_id = %s", (user,))
    check("Letting a player sign up here again takes practices first, as closing an account does",
          free and result[0] == "ok" and waiting == 0, f"{free} {result} {waiting}"[:300])


def scenario_mix(c, seconds=12, workers=20, seed=None):
    """Everyone does anything: players book, switch, cancel and pay (Stripe's messages come twice), admins add people,
    move limits, give credit and pause memberships, and the hold timer and refund worker run, all at once."""
    label = f"{workers} people doing anything at once for {seconds} seconds"
    seed = seed or int(os.environ.get("RUSH_SEED", 1))
    rnd = random.Random(seed)
    people = players(c, 24, 8, "mix")
    admin = players(c, 1, 0, "mixadmin")[0]
    c.execute("update public.profiles set role = 'admin' where id = %s", (admin,))
    places = [practice(c, rnd.choice([2, 3, 4]), 1, hours) for hours in (10, 30, 54, 80)]
    # One that starts soon, for walk-ins at the pool.
    soon = practice(c, 4, 1, 1)
    c.execute("update public.practices set starts_at = now() + interval '20 minutes' where id = %s", (soon,))
    places.append(soon)
    for u in people[8:14]:
        c.execute("insert into public.account_credit (user_id, cents, reason, note) values (%s, %s, 'added', 'x')",
                  (u, rnd.choice([500, 1500, 4000])))
    for u in people[14:17]:
        c.execute("insert into public.credits (user_id, kinds, granted, source, note) "
                  "values (%s, '{practice}', 2, 'coach', 'x')", (u,))
    c.execute("insert into public.discount_codes (code, percent_off, for_practices) values ('MIXRUSH', 50, true) "
              "on conflict do nothing")
    lock, done, broken, paid = threading.Lock(), {}, set(), {}
    until = time.time() + seconds
    usual = {"claim": 30, "switch": 4, "cancel": 14, "pay": 18, "again": 4, "credit": 8, "timer": 6, "refunds": 6,
             "admin cancel": 3, "limit": 4, "add": 4, "grant": 2, "give": 2, "pause": 1, "member": 2, "pack": 3, "code": 4}

    def one(k, sql, args=()):
        return k.execute(sql, args).fetchone()

    def act(k, r, what):
        u, pid = r.choice(people), r.choice(places)
        if what == "claim":
            return tap(u, pid, r.choice(["field", "field", "goalie"]))(k)
        if what == "add":
            return as_admin(admin, "select public.coach_add_player(%s, %s, 'field')::text", (soon, u))(k)
        if what == "grant":
            return as_admin(admin, "select public.coach_grant_credits(%s, '{practice}', 1, null, 'x')::text", (u,))(k)
        if what == "give":
            return as_admin(admin, "select public.coach_change_account_credit(%s, %s, 'x')",
                            (u, r.choice([500, -300, 1500])))(k)
        if what == "pause":
            return as_admin(admin, "select public.coach_save_pause(%s, current_date + 1, current_date + 5, 'x')::text",
                            (u,))(k)
        if what == "code":
            return as_player(u, r.choice(["select public.set_my_discount_code('MIXRUSH')::text",
                                          "select public.clear_my_discount_code()::text"]))(k)
        if what == "limit":
            return k.execute("update public.practices set field_cap = %s where id = %s", (r.choice([2, 3, 4, 5]), pid))
        if what == "timer":
            # Some holds run out a moment from now, as they do by themselves.
            k.execute("update public.signups set hold_expires_at = clock_timestamp() + interval '60 milliseconds' "
                      "where id in (select id from public.signups where status = 'pending' and hold_expires_at > now() "
                      "and practice_id = any(%s::uuid[]) order by random() limit 1 for update skip locked)", (places,))
            return one(k, "select public.expire_holds()")
        if what == "refunds":
            for sid, cents in k.execute("select signup_id, amount_cents from public.refunds_due() limit 3").fetchall():
                one(k, "select public.record_refund(%s, %s, %s, true)", (sid, "re_" + uuid.uuid4().hex[:12], cents))
            return None
        if what == "member":
            return one(k, "select public.apply_subscription(%s, null, '11111111-1111-1111-1111-111111111111', %s, %s, "
                          "now() + interval '20 days', false)::text",
                       (u, "sub_mix" + u[:8], r.choice(["active", "active", "canceled", "past_due"])))
        if what == "pack":
            pack = one(k, "select public.start_pack_purchase(%s) ->> 'id'", (u,))[0]
            return pack and one(k, "select public.complete_pack_purchase(%s, %s, null, 6500, null)::text",
                                (pack, "pi_mixpack" + uuid.uuid4().hex[:12]))
        if what == "again":
            with lock:
                known = list(paid.items())
            if known:
                pi, (sid, cents, _) = r.choice(known)
                one(k, "select public.confirm_paid(%s, %s, null, %s, null)::text", (sid, pi, cents))
            return None
        found = one(k, "select id::text, status::text, amount_cents, user_id::text from public.signups "
                       "where practice_id = %s and status in ('pending', 'confirmed', 'waitlist') "
                       "order by random() limit 1", (pid,))
        if not found:
            return None
        sid, status, cents, owner = found
        if what == "switch":
            return tap(owner, pid, "goalie")(k)
        if what == "cancel":
            return one(k, "select public.cancel_signup_db(%s, %s)::text", (sid, owner))
        if what == "admin cancel":
            return one(k, "select public.cancel_signup_db(%s, %s, true)::text", (sid, admin))
        if what == "credit":
            return one(k, "select public.use_account_credit(%s)::text", (sid,))
        if what == "pay" and status == "pending" and cents:
            pi = "pi_mix" + uuid.uuid4().hex[:12]
            said = one(k, "select (public.confirm_paid(%s, %s, null, %s, null))::jsonb", (sid, pi, cents))[0]
            with lock:
                paid[pi] = (sid, cents, said)
        return None

    def person(i):
        r = random.Random(seed * 1000 + i)
        with psycopg.connect(DSN, autocommit=True, options=LIMITED) as k:
            while time.time() < until:
                what = r.choices(list(usual), list(usual.values()))[0]
                try:
                    act(k, r, what)
                    with lock:
                        done[what] = done.get(what, 0) + 1
                except psycopg.Error as e:
                    if e.sqlstate != "P0001":  # a refusal in words is fine; anything else is a fault
                        with lock:
                            broken.add(f"{what}: {e.sqlstate} {e.diag.message_primary}")
                back_to_server(k)

    threads = [threading.Thread(target=person, args=(i,)) for i in range(workers)]
    with time_limit(seconds + 60):
        for t in threads:
            t.start()
        for t in threads:
            t.join()
    time.sleep(0.1)
    c.execute("select public.expire_holds()")
    print(f"      ({sum(done.values())} things done, {len(paid)} payments; RUSH_SEED={seed})")
    check(f"{label}: no deadlocks or faults", not broken, "; ".join(sorted(broken))[:400])
    for what in usual:
        check(f"{label}: '{what}' happened", done.get(what, 0) > 0)
    for i, pid in enumerate(places):
        if pid != soon:  # people at the pool can be added over the limit, on purpose
            check_practice(f"{label}: practice {i + 1}", c, pid)
    wrong = [pi for pi, (_, cents, said) in paid.items() if said.get("ok") and c.execute(
        "select coalesce(sum(amount_cents), 0) from public.payments where stripe_id = %s", (pi,)).fetchone()[0] != cents]
    check(f"{label}: every payment that bought a spot is recorded once", not wrong, str(wrong[:3]))
    below = c.execute("select count(*) from unnest(%s::uuid[]) u where public.teamup_credit_cents(u) + "
                      "(select coalesce(sum(cents), 0) from public.account_credit where user_id = u) < 0", (people,))
    check(f"{label}: nobody's account credit goes below zero", below.fetchone()[0] == 0)
    below = c.execute("select count(*) from public.credits k where public.credits_left(k.id) < 0")
    check(f"{label}: no session credit is used twice", below.fetchone()[0] == 0)
    over = c.execute("select count(*) from (select payment_intent from public.payments where payment_intent is not null "
                     "group by 1 having sum(amount_cents) < 0) x")
    check(f"{label}: nothing is refunded twice", over.fetchone()[0] == 0)


def scenario_practice_first(c):
    """Whatever changes a booking takes its practice first. Here one request has the practice and is about to take the
    booking, while another starts on the same booking: it has to wait without holding the booking itself. Session credits
    come before account credit in the same way."""
    c.execute("insert into public.discount_codes (code, percent_off, for_practices) values ('HALFRUSH', 50, true) "
              "on conflict do nothing")
    admin = players(c, 1, 0, "firstadmin")[0]
    c.execute("update public.profiles set role = 'admin' where id = %s", (admin,))

    def held(u):
        pid = practice(c, 2, 1, 60)
        c.execute("insert into public.account_credit (user_id, cents, reason, note) values (%s, 500, 'added', 'x')", (u,))
        return pid, c.execute(
            "insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at) values "
            "(%s, %s, 'field', 'pending', 1500, now() + interval '20 minutes') returning id", (pid, u)).fetchone()[0]

    def owed(u):
        pid = practice(c, 2, 1, 1)
        c.execute("update public.practices set starts_at = now() - interval '5 minutes', cancel_by = now() - interval "
                  "'1 hour' where id = %s", (pid,))
        c.execute("update public.profiles set stripe_customer_id = %s, card_charge_ok_at = now() where id = %s",
                  ("cus_first" + u[:8], u))
        return pid, c.execute(
            "insert into public.signups (practice_id, user_id, role, status, amount_cents, owed_since, added_by) values "
            "(%s, %s, 'field', 'confirmed', 1500, now(), %s) returning id", (pid, u, admin)).fetchone()[0]

    def charge(u, sid):
        return as_server("select (public.reserve_coach_charge(%s, %s, %s, 'pm_x', 'visa 4242') ? 'attempt')::text",
                         (sid, admin, "cus_first" + u[:8]))

    def pack(u):
        c.execute("insert into public.practices (kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap) "
                  "values ('bootcamp', 'Rush order', 'Rush test', now() + interval '9 days', "
                  "now() + interval '9 days 2 hours', 3000, 100, 0)")
        bought = c.execute("select public.start_pack_purchase(%s) ->> 'id'", (u,)).fetchone()[0]
        c.execute("select public.complete_pack_purchase(%s, %s, null, 6500, null)", (bought, "pi_first" + u[:8]))
        packs[u] = bought
        return c.execute("select credit_id from public.pack_purchases where id = %s", (bought,)).fetchone()[0], u

    def refund_to_card(u, _):
        cents = c.execute("select (public.pack_refund_plan(%s, %s) ->> 'card_cents')::int", (packs[u], admin)).fetchone()[0]
        return as_server("select (public.record_pack_refund(%s, %s, %s, %s) ->> 'already' = 'false')::text",
                         (packs[u], admin, "re_first" + u[:8], cents))

    def turn(u, pid):
        return c.execute("select hashtextextended(%s || ':' || to_char(starts_at at time zone 'America/Los_Angeles', "
                         "'YYYY-MM'), 0) from public.practices where id = %s", (u, pid)).fetchone()[0]

    def open_spot(u):
        # Someone whose turn comes before theirs waits for the same practice.
        pid = practice(c, 2, 1, 1)
        c.execute("update public.practices set starts_at = now() + interval '20 minutes' where id = %s", (pid,))
        other = next(x for x in (players(c, 1, 0, f"firstother{i}")[0] for i in range(60)) if turn(x, pid) < turn(u, pid))
        for who in (other, u):
            waiting[who] = c.execute("insert into public.signups (practice_id, user_id, role, status) values "
                                     "(%s, %s, 'field', 'waitlist') returning id", (pid, who)).fetchone()[0]
        return turn(other, pid), turn(u, pid)

    def annual(u, _):
        plan = c.execute("insert into public.plans (name, amount_cents, interval, billing, duration_days) values "
                         "('Rush annual', 60000, 'year', 'once', 365) returning id").fetchone()[0]
        return as_server("select public.record_membership_once(%s, null, %s, %s, %s, 60000, null) ->> 'ok'",
                         (u, plan, "cs_first" + u[:8], "pi_first" + u[:8]))

    packs, waiting = {}, {}
    turns = ("select pg_advisory_xact_lock(%s)", "select pg_advisory_xact_lock(%s)")
    booking = ("select 1 from public.practices where id = %s for update",
               "select 1 from public.signups where id = %s for update")
    credit = ("select 1 from public.credits where id = %s for no key update", "select public.lock_account_credit(%s)")
    ways = {
        "a discount code is entered": (held, lambda u, sid: as_player(
            u, "select public.set_my_discount_code('HALFRUSH') ->> 'ok'"), booking),
        "an annual membership is paid for": (lambda u: (held(u)[0], u), annual, (
            booking[0], "select 1 from public.profiles where id = %s for no key update")),
        "a saved card is charged for an owed practice": (owed, charge, booking),
        "an open spot is claimed from the waitlist": (open_spot, lambda u, _: as_player(
            u, "select ((public.claim_open_spot(%s)).status = 'pending')::text", (waiting[u],)), turns),
        "a pack is refunded as account credit": (pack, lambda u, _: as_admin(
            admin, "select (public.coach_refund_pack_as_credit(%s) ->> 'already' = 'false')::text", (packs[u],)), credit),
        "a pack's card refund is recorded": (pack, refund_to_card, credit),
    }
    for what, (start, job, (first, then)) in ways.items():
        label = f"{what} while something else changes it"
        u = players(c, 1, 0, "first")[0]
        outer, inner = start(u)
        work, said = job(u, inner), {}
        with (time_limit(20), psycopg.connect(DSN, options=LIMITED) as one,
              psycopg.connect(DSN, autocommit=True, options=LIMITED) as two):
            one.execute(first, (outer,))

            def run():
                try:
                    said["two"] = work(two)
                except psycopg.Error as e:
                    said["two"] = f"error: {e.diag.message_primary}"
            t = threading.Thread(target=run)
            t.start()
            for _ in range(500):
                if c.execute("select cardinality(pg_blocking_pids(%s)) > 0", (two.info.backend_pid,)).fetchone()[0]:
                    break
                time.sleep(0.01)
            try:
                one.execute(then, (inner,))
                said["one"] = "ok"
            except psycopg.Error as e:
                said["one"] = f"error: {e.diag.message_primary}"
            one.rollback()
            t.join()
        check(f"{label}: neither stops the other", said == {"one": "ok", "two": "true"}, str(said))

    # Another spot starts being held for them while the code waits for the first one's practice.
    u = players(c, 1, 0, "first")[0]
    pid, _ = held(u)
    said = {}
    with (time_limit(20), psycopg.connect(DSN, options=LIMITED) as one, psycopg.connect(DSN, options=LIMITED) as three,
          psycopg.connect(DSN, autocommit=True, options=LIMITED) as two):
        one.execute(booking[0], (pid,))

        def enter():
            try:
                said["code"] = as_player(u, "select public.set_my_discount_code('HALFRUSH') ->> 'ok'")(two)
            except psycopg.Error as e:
                said["code"] = f"error: {e.diag.message_primary}"

        def waits_for(blocker):
            for _ in range(500):
                pids = c.execute("select pg_blocking_pids(%s)", (two.info.backend_pid,)).fetchone()[0]
                if blocker.info.backend_pid in pids:
                    return True
                time.sleep(0.01)
            return False
        t = threading.Thread(target=enter)
        t.start()
        waits_for(one)
        other, sid = held(u)
        three.execute(booking[0], (other,))
        one.rollback()
        said["waits"] = waits_for(three)
        try:
            three.execute(booking[1], (sid,))
            said["other"] = "ok"
        except psycopg.Error as e:
            said["other"] = f"error: {e.diag.message_primary}"
        three.rollback()
        t.join()
    due = c.execute("select array_agg(amount_cents + credit_cents) from public.signups where user_id = %s", (u,)).fetchone()[0]
    check("a spot is held while a discount code waits: neither stops the other, and the code counts for both",
          said == {"code": "true", "waits": True, "other": "ok"} and len(due) == 2 and max(due) < 1500, f"{said} {due}")


def scenario_big(c):
    scenario_rush(c, 100, 30)


if __name__ == "__main__":
    build_database()
    with psycopg.connect(DSN, autocommit=True) as conn:
        scenario_rush(conn)
        scenario_double_tap(conn)
        scenario_roles(conn)
        scenario_dropin_limit(conn)
        scenario_churn(conn)
        scenario_expiry_slow_signup(conn)
        scenario_expiry_race(conn)
        scenario_late_payment(conn)
        scenario_membership_race(conn)
        scenario_crossed_waitlist_claims(conn)
        scenario_subscription_race(conn)
        scenario_once_duplicate(conn)
        scenario_recurring_checkout_race(conn)
        scenario_pack_refund_race(conn)
        scenario_credit_two_months(conn)
        scenario_card_and_credit(conn)
        scenario_failed_refund_blocks_late_recording(conn)
        scenario_refund_fails_while_recorded(conn)
        scenario_pack_refund_fails(conn)
        scenario_close_while_booking(conn)
        scenario_close_while_given_credit(conn)
        scenario_settling(conn)
        scenario_owed_meanwhile(conn)
        for _ in range(8):  # the timer takes the two practices in either order
            scenario_two_waitlists(conn)
        scenario_practice_first(conn)
        scenario_teamup_copy(conn)
        scenario_teamup_connect(conn)
        scenario_teamup_exception(conn)
        scenario_mix(conn)
        scenario_big(conn)
    print()
    if failures:
        print(f"{len(failures)} RUSH CHECK(S) FAILED")
        sys.exit(1)
    print("ALL RUSH CHECKS PASSED")
