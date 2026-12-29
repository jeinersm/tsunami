// @ts-check
// CSV files chosen in Coach tools (TeamUp and USA Water Polo exports), read in the browser.
// RFC 4180 CSV: quoted fields, doubled quotes, commas and line breaks inside quotes, a leading byte-order mark.
export function parseCsv(text) {
  const rows = [];
  let row = [], f = "", q = false;
  text = text.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          f += '"';
          i++;
        } else q = false;
      } else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(f);
      f = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(f);
      rows.push(row);
      row = [];
      f = "";
    } else f += c;
  }
  if (q) throw new Error("The CSV ends inside a quoted field.");
  if (f !== "" || row.length) {
    row.push(f);
    rows.push(row);
  }
  // A repeated column name keeps its first column; later ones become "Name (2)", "Name (3)". TeamUp's Customer List has
  // two "Gender" columns: the person's gender first, then its binary field.
  const seen = {};
  const head = (rows.shift() || []).map((x) => x.trim()).map((x) =>
    (seen[x] = (seen[x] || 0) + 1) > 1 ? x + " (" + seen[x] + ")" : x
  );
  const hasData = (r) => r.some((x) => x.trim() !== "");
  const invalid = rows.findIndex((r) => hasData(r) && r.length !== head.length);
  if (invalid >= 0) {
    throw new Error("CSV record " + (invalid + 2) + " has a different number of fields than its header.");
  }
  return { head, rows: rows.filter(hasData).map((r) => Object.fromEntries(head.map((k, i) => [k, r[i]]))) };
}
