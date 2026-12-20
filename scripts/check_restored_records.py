"""Compare representative COPY records inside the isolated backup rehearsal."""

import re
import subprocess
import sys
from pathlib import Path

BARE_IDENTIFIER = rb"[a-z_][a-z_0-9]*"
IDENTIFIER = rb'(?:"' + BARE_IDENTIFIER + rb'"|' + BARE_IDENTIFIER + rb')'
COPY_HEADER = re.compile(
    rb"^COPY (" + IDENTIFIER + rb"\." + IDENTIFIER + rb") "
    rb"(\(" + IDENTIFIER + rb"(?:, " + IDENTIFIER + rb")*\)) FROM stdin;$"
)


def read_samples(dump, expected_tables):
    samples = {}
    table = None
    copying = False
    for raw_line in dump:
        line = raw_line.rstrip(b"\n")
        if copying:
            if line == b"\\.":
                copying = False
            elif table is not None:
                columns, first, _ = samples[table]
                samples[table] = columns, line if first is None else first, line
            continue

        if not line.startswith(b"COPY "):
            continue
        copying = True
        header = COPY_HEADER.fullmatch(line)
        table = header[1].replace(b'"', b"").decode() if header else None
        if table not in expected_tables:
            table = None
        if table is not None:
            if table in samples:
                raise ValueError("Duplicate COPY block")
            samples[table] = header[2].decode(), None, None

    if copying or samples.keys() != expected_tables:
        raise ValueError("Missing or incomplete representative COPY block")
    return samples


def matches_samples(container, table, columns, rows):
    # Table names are allowlisted by the rehearsal script. Column names were validated above.
    sql = (
        "set time zone 'UTC'; set datestyle = 'ISO, MDY'; "
        "set extra_float_digits = 3; set bytea_output = 'hex'; "
        f"copy {table} {columns} to stdout;"
    )
    cmd = ["docker", "exec", "-i", container, "psql", "-XqAt", "-v", "ON_ERROR_STOP=1",
           "-U", "postgres", "-d", "postgres", "-c", sql]
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as process:
        assert process.stdout is not None
        remaining = set(rows)
        for line in process.stdout:
            remaining.discard(line.rstrip(b"\n"))
        return process.wait() == 0 and not remaining


def main():
    dump, container, *tables = sys.argv[1:]
    with Path(dump).open("rb") as archive:
        samples = read_samples(archive, set(tables))
    verified = 0
    for table, (columns, first, last) in samples.items():
        if first is None:
            continue
        if not matches_samples(container, table, columns, (first, last)):
            raise SystemExit(f"Representative records did not match in {table}.")
        verified += 1
    print(f"Representative COPY records matched in {verified} nonempty tables.")


if __name__ == "__main__":
    main()
