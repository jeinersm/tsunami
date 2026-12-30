"""Mistakes in database functions that have caused real bugs, looked for in every function in supabase/schema.sql.

1. TeamUp's words for how a visit ended come in more than one spelling ('Attended', 'attended'), so a function asks
   teamup.session_status() and never compares with 'Attended' itself.
2. A function that says how many spots are taken gets the number from spots_taken() or practice_counts, which include
   TeamUp bookings and held spots, and doesn't count signups itself.
3. A check for a practice already at that time says what it does about canceled ones.
"""

import re
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
FUNCTION = re.compile(r"^CREATE FUNCTION ([\w.]+)\(((?:.*\n)*?)    (?:AS (\$\w*\$)([\s\S]*?)\3;|(BEGIN ATOMIC[\s\S]*?\nEND;))", re.M)
COUNTS_SPOTS = re.compile(r"\bspots_taken\(|\bpractice_counts\b|\boccupied\(")


def problems(schema):
    for name, head, _, quoted, atomic in FUNCTION.findall(schema):
        body = re.sub(r"--.*", "", quoted or atomic)
        if re.search(r"(=|<>|!=|\bin\s*\([^()]*?)\s*'Attended'", body):
            yield f"{name} compares with 'Attended'. Use teamup.session_status(status, starts_at) = 'came'."
        if "field_taken" in head and re.search(r"\bpublic\.signups\b", body) and not COUNTS_SPOTS.search(body):
            yield f"{name} counts signups itself. Use public.spots_taken(), which includes TeamUp and held spots."
        for check in re.finditer(r"\bexists\s*\(\s*select\b[^;]*?\bfrom public\.practices\b([^;]*)", body, re.I):
            inside, depth = "", 1
            for letter in check[1]:
                depth += (letter == "(") - (letter == ")")
                if not depth:
                    break
                inside += letter
            if re.search(r"\bstarts_at\s*(=|in\b)", inside) and "cancelled" not in inside:
                yield f"{name} looks for a practice at the same time without saying whether a canceled one counts."


if __name__ == "__main__":
    # Each rule must catch the mistake it is for.
    sample = "CREATE FUNCTION public.f(){0} RETURNS int\n    AS $$\n{1}\n$$;"
    for head, body in (
        ("", "select 1 where a.status = 'Attended'"),
        (" RETURNS TABLE(field_taken int)", "select count(*) from public.signups"),
        ("", "select exists (select 1 from public.practices p where p.starts_at = t and (p.title = n))"),
    ):
        assert len(list(problems(sample.format(head, body)))) == 1, body
    schema = (root / "supabase" / "schema.sql").read_text()
    functions, found = len(FUNCTION.findall(schema)), list(problems(schema))
    if functions < 500 or functions != len(re.findall(r"^CREATE FUNCTION ", schema, re.M)):
        sys.exit(f"Only {functions} functions could be read from supabase/schema.sql.")
    if found:
        sys.exit("\n".join(found))
    print(f"No known mistakes in {functions} database functions.")
