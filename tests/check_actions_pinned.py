#!/usr/bin/env python3
"""Every GitHub Action a workflow uses must be pinned to a full commit SHA, so a moved tag can't change what CI runs.

    uses: actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 # v5    ok
    uses: actions/checkout@v5                                               refused
    uses: ./.github/workflows/tests.yml                                     ok (this repo's own workflow)

Dependabot (.github/dependabot.yml) proposes updates and keeps the version comment current.
"""
import pathlib
import re
import sys

USES = re.compile(r"^\s*(?:-\s*)?uses:\s*([^\s#]+)")
PINNED = re.compile(r"^[\w.-]+/[\w./-]+@[0-9a-f]{40}$")

bad = []
for path in sorted(pathlib.Path(".github/workflows").glob("*.y*ml")):
    for n, line in enumerate(path.read_text().splitlines(), 1):
        m = USES.match(line)
        if m and not m.group(1).startswith("./") and not PINNED.match(m.group(1)):
            bad.append(f"{path}:{n}: {m.group(1)}")

if bad:
    print("Pin these actions to a full commit SHA, with the version in a comment (# v5):")
    print("\n".join("  " + b for b in bad))
    sys.exit(1)
print("Every action is pinned to a commit SHA.")
