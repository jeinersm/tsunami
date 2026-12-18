// DOM construction and display helpers shared by the browser views.
export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "style") e.setAttribute("style", v);
    else if (k in e && k !== "list") { try { e[k] = v; } catch (_) { e.setAttribute(k, v); } }
    else e.setAttribute(k, v);
  }
  for (const c of kids.flat(2)) { if (c == null || c === false) continue; e.append(c.nodeType ? c : document.createTextNode(String(c))); }
  return e;
}

export const TZ = "America/Los_Angeles";
export const F = (ms, o) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...o }).format(new Date(ms));
export const tm = (ms) => F(ms, { hour: "numeric", minute: "2-digit" });
export function range(p) { const a = tm(p.start), b = tm(p.end); return (a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a) + "–" + b; }
export const ms = (iso) => (iso ? Date.parse(iso) : 0);
export const pacificDate = (msv) => F(msv, { year: "numeric", month: "2-digit", day: "2-digit" }).replace(/(\d+)\/(\d+)\/(\d+)/, "$3-$1-$2");
export const plural = (n, w) => n + " " + w + (n === 1 ? "" : "s");
