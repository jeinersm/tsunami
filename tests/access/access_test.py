#!/usr/bin/env python3
"""Access test: a player, a visitor and an admin without two-step sign-in go after someone else's data.

  pip install -r tests/rush/requirements.txt
  python3 tests/access/access_test.py        # builds a fresh database called "access" and tries everything

The setup of tests/name_change_test.sql gives Quillon something in every feature, and this adds private details to the
profile. Then each of the others reads every table and view, tries to change every column of every table, and calls every
function the app can call, with Quillon's ids for the arguments. After each call it looks for Quillon's private details
in the answer, and for rows about Quillon that changed.

When it fails:
 * "was shown": the answer has a private detail of someone else's. If it's meant to (a coach's page), check who can call it.
 * "changed": the call changed a row about someone else. If it's meant to (a vote for them), add it to MEANT_TO with why.

ACCESS_TRIES=25 tries more mixes of arguments than CI does, and ACCESS_SEED picks other ones.
Connects as postgres to localhost (PGPASSWORD defaults to "postgres"). Never point this at the real project.
"""
import json
import os
import random
import subprocess
import sys

import psycopg

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DB = os.environ.get("ACCESS_DB", "access")
HOST, PORT = os.environ.get("PGHOST", "127.0.0.1"), os.environ.get("PGPORT", "5432")
PASSWORD = os.environ.get("PGPASSWORD", "postgres")
DSN = f"host={HOST} port={PORT} user=postgres password={PASSWORD} dbname="
TRIES = int(os.environ.get("ACCESS_TRIES", 8))
SCHEMAS = ("public", "teamup", "usawp", "practice_scheduling")
VICTIM, ADMIN = "fa000000-0000-0000-0000-000000000001", "fa000000-0000-0000-0000-000000000002"
PLAYER, NEWCOMER = "fa000000-0000-0000-0000-000000000003", "fa000000-0000-0000-0000-000000000004"
PRACTICES = [f"fa000000-0000-0000-0000-0000000000{n}" for n in (11, 12, 13, 14)]

# Calls that are meant to leave something about another player, and why.
MEANT_TO = {
    "public.add_award_note": "a note for the award jar can name anyone",
    "public.ask_for_help": "a question to the board keeps what was typed",
    "public.ask_to_walk_in": "Quillon offered to walk in with them",
    "public.tell_first_practice": "Quillon offered to walk in with them",
    "public.ask_to_watch": "asks a teammate to watch, and tells them",
    "public.answer_watch": "answers what a teammate asked",
    "public.tell_watched": "answers what a teammate asked",
    "public.vote_superlative": "a vote for a teammate",
    "public.set_superlatives_running": "leaving the vote also removes votes for the one who leaves",
    "public.leave_new_player_waitlist": "their own place on the waitlist, where Quillon is their host",
    "public.save_my_drag_name": "their own profile, with the id they typed in it",
    "public.sign_waiver": "their own signature, as they typed it",
    "public.bless_newcomer": "a blessing for a teammate",
    "public.suggest_play": "their own play, as they typed it",
    "public.send_feedback": "their own message, as they typed it",
}
# Quillon's private details, and what each is. The skill note is Pat's own too, so it isn't here.
PRIVATE = {"player@nc.example": "email", "sub_nc": "subscription", "pi_nc": "payment", "pi_pack": "pack payment",
           "Left handed": "staff note", "Late fees": "reason for a block", "970009": "USA Water Polo number",
           "Card declined": "failed payment", "push.example/nc": "phone alerts address"}
DETAILS = ("phone", "emergency_name", "emergency_phone", "address_line1", "medical_notes", "allergies", "legal_name",
           "emergency_note", "tier_note")
PRIVATE |= {f"ZQ-{d}": d.replace("_", " ") for d in DETAILS}


def build_database():
    with psycopg.connect(DSN + "postgres", autocommit=True) as c:
        c.execute(f"drop database if exists {DB} with (force)")
        c.execute(f"create database {DB}")
    schema = subprocess.run([sys.executable, "tests/db_test_sources.py"], cwd=ROOT, check=True, text=True,
                            capture_output=True).stdout
    with open(os.path.join(ROOT, "tests/name_change_test.sql")) as f:
        setup = f.read().split("-- ---- The two places to look ----")[0]
    details = ", ".join(f"{d} = 'ZQ-{d}'" for d in DETAILS)
    script = schema + "\\i tests/db/complete_profile.sql\n" + setup + f"""
select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
set local session_replication_role = replica;
update public.profiles set role = 'player', {details} where id = '{VICTIM}';
commit;
"""
    out = subprocess.run(["psql", "-v", "ON_ERROR_STOP=1", "-q", "-h", HOST, "-p", PORT, "-U", "postgres", DB],
                         input=script, text=True, capture_output=True, cwd=ROOT,
                         env={**os.environ, "PGPASSWORD": PASSWORD})
    if out.returncode:
        sys.exit("Could not build the test database:\n" + out.stderr[-2000:])


class Attempt:
    """One person trying everything, each time in a transaction that is undone."""

    def __init__(self, label, user, aal="aal2"):
        self.label, self.user, self.aal = label, user, aal
        self.role = "authenticated" if user else "anon"
        self.rnd = random.Random(f"{os.environ.get('ACCESS_SEED', 1)} {label}")
        self.found, self.calls = set(), 0
        self.c = psycopg.connect(DSN + DB)
        names = "select format('%%I.%%I', n.nspname, c.relname) from pg_class c join pg_namespace n " \
                "on n.oid = c.relnamespace where c.relkind = any(%s) and n.nspname = any(%s) order by 1"
        self.tables = [r[0] for r in self.rows(names, (["r"], list(SCHEMAS)))]
        self.views = [r[0] for r in self.rows(names, (["v", "m"], list(SCHEMAS)))]
        self.ids = self.known_ids()
        self.before = {t: self.about(t) for t in self.tables}
        self.c.rollback()

    def rows(self, sql, args=None):
        return self.c.execute(sql, args).fetchall()

    def about(self, table):
        return self.rows(f"select count(*) from {table} r where to_jsonb(r)::text like %s", (f"%{VICTIM}%",))[0][0]

    def known_ids(self):
        found = [VICTIM, *PRACTICES]
        for t in self.tables:
            keys = self.rows("select format_type(atttypid, null) from pg_attribute where attrelid = %s::regclass "
                             "and attname = 'id'", (t,))
            if keys and keys[0][0] == "uuid":
                found += [str(r[0]) for r in self.rows(f"select id from {t} r order by to_jsonb(r)::text like %s desc "
                                                       "limit 3", (f"%{VICTIM}%",))]
        return found

    def sign_in(self):
        claims = {"sub": self.user, "aal": self.aal} if self.user else {"role": "anon"}
        self.c.execute("select set_config('request.jwt.claim.sub', %s, true), set_config('request.jwt.claims', %s, true)",
                       (self.user or "", json.dumps(claims)))
        self.c.execute(f"set local role {self.role}")

    def shown(self, where, text, typed=()):
        for detail, what in PRIVATE.items():
            if detail in text and not any(detail in str(t) for t in typed):
                self.found.add(f"{self.label} was shown someone else's {what} by {where}")

    def value(self, arg, kind):
        pick = self.rnd.choice
        fixed = {"p_user": VICTIM, "p_player": VICTIM, "p_member": VICTIM, "p_person": VICTIM, "p_choice": VICTIM,
                 "p_watcher": VICTIM, "p_practice": pick(PRACTICES), "p_email": "player@nc.example",
                 "p_query": "quillon", "p_endpoint": "https://push.example/nc"}
        if arg in fixed and self.rnd.random() < 0.9:
            return fixed[arg]
        base = kind.removesuffix("[]")
        one = {"uuid": pick(self.ids), "boolean": pick(["true", "false"]), "date": pick(["2027-01-10", "2027-02-01"]),
               "jsonb": "{}", "text": pick(["practice", "field", "in", "yes", "2", "Name Pool", VICTIM])}.get(base)
        if one is None:
            one = "2027-01-10T02:00Z" if base.startswith("time") else pick(["1", "7", "100"])
        return [one] if kind.endswith("[]") else one

    def read_and_write_tables(self):
        for t in self.tables + self.views:
            try:
                self.sign_in()
                self.shown(t, self.rows(f"select coalesce(jsonb_agg(to_jsonb(r)), '[]')::text from {t} r")[0][0])
            except psycopg.Error:
                pass
            self.c.rollback()
        for t in self.tables:
            columns = self.rows("select attname from pg_attribute where attrelid = %s::regclass and attnum > 0 "
                                "and not attisdropped and attgenerated = ''", (t,))
            self.c.rollback()
            for sql in [f"update {t} set {c} = {c}" for (c,) in columns] + [f"delete from {t}"]:
                try:
                    self.sign_in()
                    n = len(self.rows(f"{sql} returning 1"))
                    # A player may change their own profile, and nothing else directly.
                    if n > (1 if t == "public.profiles" else 0):
                        self.found.add(f"{self.label} can run: {sql} ({n} rows)")
                except psycopg.Error:
                    pass
                self.c.rollback()

    def call_functions(self):
        functions = self.rows("""
            select n.nspname || '.' || p.proname, coalesce(p.proargnames[1:p.pronargs], '{}'), p.provolatile = 'v',
              array(select format_type(t, null) from unnest(p.proargtypes::oid[]) with ordinality x(t, o) order by o)
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = any(%s) and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype
              and has_function_privilege(%s, p.oid, 'execute') order by 1""", (list(SCHEMAS), self.role))
        self.c.rollback()
        for name, args, writes, kinds in functions:
            for _ in range(TRIES if args else 1):
                values = [self.value(a, k) for a, k in zip(args, kinds)]
                self.calls += 1
                try:
                    start = int(self.rows("select pg_current_xact_id()::text")[0][0]) % 2**32
                    self.sign_in()
                    places = ", ".join(f"%s::{k}" for k in kinds)
                    self.shown(name, self.rows(f"select coalesce(jsonb_agg(to_jsonb(r)), '[]')::text from {name}({places}) r",
                                               values)[0][0], values)
                    if writes and name not in MEANT_TO:
                        self.c.execute("reset role")
                        for t in self.tables:
                            hit = self.rows(f"select 1 from {t} r where xmin::text::bigint >= %s "
                                            "and to_jsonb(r)::text like %s limit 1", (start, f"%{VICTIM}%"))
                            if hit or self.about(t) < self.before[t]:
                                self.found.add(f"{self.label} changed someone else's row in {t} with {name}{values}")
                except psycopg.Error:
                    pass  # refused, as it should be
                self.c.rollback()
        return len(functions)


if __name__ == "__main__":
    build_database()
    failures = []
    for person in (Attempt("A visitor", None), Attempt("A player", PLAYER), Attempt("A new player", NEWCOMER),
                   Attempt("An admin without two-step sign-in", ADMIN, "aal1")):
        person.read_and_write_tables()
        count = person.call_functions()
        print(f"{'FAIL' if person.found else 'PASS'}  {person.label}: {len(person.tables)} tables, "
              f"{count} functions, {person.calls} calls")
        failures += sorted(person.found)
    if failures:
        print("\n" + "\n".join(failures) + f"\n\n{len(failures)} ACCESS CHECK(S) FAILED")
        sys.exit(1)
    print("ALL ACCESS CHECKS PASSED")
