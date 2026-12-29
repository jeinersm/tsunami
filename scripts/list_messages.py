#!/usr/bin/env python3
"""Every short message the site shows: errors, confirmations and empty screens, in one list to review (docs/messages.md).

    scripts/list_messages.py           write the list
    scripts/list_messages.py --check   exit 1 if it is out of date (CI runs this)

It reads the text inside the calls that show a message (toast, act, fieldError, showProblem, ask, throw new Error) and
the elements that stand in for something missing or wrong (class "empty" or "banner"). Text put together as the app
runs is listed piece by piece, with "…" for what is filled in.
"""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "docs/messages.md"
SKIP = {"debug.js", "styleguide.js", "sw.js", "config.js"}
# What starts a message -> the heading it is listed under.
STARTS = [
    (r"\b(?:fieldError|showProblem)\(", "Errors"),
    (r"\bnew Error\(", "Errors"),
    (r"\btoast\(", "Notes at the foot of the screen"),
    (r"(?<![\w.])act\(", "Confirmations"),
    (r"(?<![\w.])ask\(", "Questions before doing something"),
    (r'\bh\(\s*"\w+",\s*\{[^{}]*?class: "empty', "Empty screens"),
    (r'\bh\(\s*"\w+",\s*\{[^{}]*?class: "banner', "Banners"),
]
ORDER = ["Errors", "Banners", "Notes at the foot of the screen", "Confirmations", "Questions before doing something",
         "Empty screens"]


def skip_regex(code, start):
    """Return index past a JS regex literal starting at start, or None if invalid."""
    j, in_class = start + 1, False
    while j < len(code):
        ch = code[j]
        if ch == "\n":
            return None
        if ch == "\\":
            j += 2
            continue
        if in_class:
            if ch == "]":
                in_class = False
            j += 1
            continue
        if ch == "[":
            in_class = True
            j += 1
            continue
        if ch == "/":
            if j == start + 1:
                return None
            j += 1
            while j < len(code) and (code[j].isalnum() or code[j] == "_"):
                j += 1
            return j
        j += 1
    return None


def tokens(code, start):
    """Yield (kind, text, depth) from an opening parenthesis to its match; strings come whole."""
    i, depth = start, 0
    while i < len(code):
        c = code[i]
        if code.startswith("//", i):
            i = code.index("\n", i)
            continue
        if code.startswith("/*", i):
            i = code.index("*/", i) + 2
            continue
        if c in "\"'`":
            j = i + 1
            while code[j] != c:
                j += 2 if code[j] == "\\" else 1
            yield "text", code[i + 1:j], depth
            i = j + 1
            continue
        if c == "/" and re.search(r"[(,=:\[!&|?]\s*$", code[max(0, i - 4):i]):
            end = skip_regex(code, i)
            if end is not None:
                i = end
                continue
        if c in "([{":
            depth += 1
        elif c in ")]}":
            depth -= 1
            if depth == 0:
                return
        yield "code", c, depth
        i += 1


def is_words(text):
    """Text someone reads: words with a capital or a space, not a name, a class list, a path or a selector."""
    return bool(re.search(r"[A-Za-z]{2}", text)) and (" " in text.strip() or re.match(r"[A-Z][a-z]+[.!?]$", text)) \
        and not re.search(r"^[#./\[]|^[a-z-]+( [a-z-]+){0,3}$|[{}]|::|^\w+\(|=", text)


def messages(path):
    code = path.read_text()
    found = []
    for pattern, heading in STARTS:
        for m in re.finditer(pattern, code):
            line = code.count("\n", 0, m.start()) + 1
            if re.search(r"(function|const) \w*$", code[max(0, m.start() - 12):m.start()]):
                continue
            begin = m.start() + code[m.start():].index("(")
            piece, last_code = "", ""
            for kind, text, _ in tokens(code, begin):
                if kind == "text":
                    joined = last_code.strip().endswith("+")
                    if joined and piece:
                        piece += text if last_code.strip() == "+" else "…" + text
                    else:
                        if is_words(piece):
                            found.append((heading, line, piece))
                        piece = ("…" if joined else "") + text
                    last_code = ""
                else:
                    last_code += text
            if is_words(piece):
                found.append((heading, line, piece))
    return found


def build():
    seen = {}
    for path in sorted((ROOT / "site").glob("*.js")):
        if path.name in SKIP:
            continue
        for heading, _, text in messages(path):
            text = text.replace("\\n", " ").replace('\\"', '"').replace("\\'", "'").strip()
            seen.setdefault(heading, {}).setdefault(text, set()).add(path.name)
    return seen


# The club's voice, as far as a script can check it: say "can't", not "cannot", and no "please".
STIFF = re.compile(r"\b(could not|cannot|can not|did not|does not|will not|have not|please)\b", re.I)


def page(seen):
    out = [
        "# Messages",
        "",
        "Every short message the site shows, written by `scripts/list_messages.py`; run it after changing one, and read",
        "the new line here. CI checks the list is current.",
        "",
        "How they sound (gold star plan, F48): like a teammate. Short and plain, \"can't\" rather than \"cannot\", never",
        "blaming the player. An error says what to do next. If money is involved, it says where the money is.",
        "",
        "`…` is filled in as the app runs, such as a name or a price, and a message built from parts is listed in parts.",
        "Messages from the database (`raise exception` in `supabase/schema.sql`) are shown as they are and aren't here.",
    ]
    for heading in ORDER:
        out += ["", "## " + heading, ""]
        for text, files in sorted(seen.get(heading, {}).items(), key=lambda x: (sorted(x[1]), x[0])):
            out.append("- " + text.replace("*", "\\*").replace("<", "&lt;") + " _(" + ", ".join(sorted(files)) + ")_")
    return "\n".join(out) + "\n"


if __name__ == "__main__":
    seen = build()
    stiff = [text for group in seen.values() for text in group if STIFF.search(text)]
    if stiff:
        sys.exit("Say it like a teammate (docs/messages.md):\n  " + "\n  ".join(stiff))
    if "--check" not in sys.argv:
        OUT.write_text(page(seen))
    elif not OUT.exists() or OUT.read_text() != page(seen):
        sys.exit("docs/messages.md is out of date. Run scripts/list_messages.py, read the new lines, and commit it.")
    print(sum(map(len, seen.values())), "messages listed in docs/messages.md.")
